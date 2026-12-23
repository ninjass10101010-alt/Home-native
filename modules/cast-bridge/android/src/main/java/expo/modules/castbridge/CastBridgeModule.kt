package expo.modules.castbridge

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.mediarouter.media.MediaRouteSelector
import androidx.mediarouter.media.MediaRouter
import com.google.android.gms.cast.CastDevice
import com.google.android.gms.cast.framework.CastContext
import com.google.android.gms.cast.framework.CastSession
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * First-party Android Cast MediaRouter bridge that works around three Android bugs
 * in `react-native-google-cast` 4.9.1:
 *
 * 1. `RNGCDiscoveryManager` registers `MediaRouter.addCallback` with `flags = 0`
 *    (no discovery flag) and drops any route with `EXTRA_SESSION_ID != null`
 *    (hiding speaker groups like "Downstairs" once a session touches them).
 * 2. `RNGCSessionManager.startSession` does not filter multizone-member routes,
 *    does not cleanly end a conflicting member-speaker session before selecting
 *    a speaker group, and silently no-ops when a stale route is already selected.
 * 3. `RNGCCastSession` caches a private `castSession` reference that can lag or
 *    go stale during switches/suspensions instead of reading `SessionManager` live.
 */
class CastBridgeModule : Module() {
  private val mainHandler = Handler(Looper.getMainLooper())
  private var discoveryAttached = false
  private var activeScanAttached = false
  private var activeScanStopRunnable: Runnable? = null

  private val passiveCallback = object : MediaRouter.Callback() {
    override fun onRouteAdded(router: MediaRouter, route: MediaRouter.RouteInfo) {
      emitDevices(router)
    }

    override fun onRouteRemoved(router: MediaRouter, route: MediaRouter.RouteInfo) {
      emitDevices(router)
    }

    override fun onRouteChanged(router: MediaRouter, route: MediaRouter.RouteInfo) {
      emitDevices(router)
    }

    override fun onRouteSelected(router: MediaRouter, route: MediaRouter.RouteInfo, reason: Int) {
      emitDevices(router)
    }

    override fun onRouteUnselected(router: MediaRouter, route: MediaRouter.RouteInfo, reason: Int) {
      emitDevices(router)
    }
  }

  private val activeScanCallback = object : MediaRouter.Callback() {
    override fun onRouteAdded(router: MediaRouter, route: MediaRouter.RouteInfo) {
      emitDevices(router)
    }

    override fun onRouteRemoved(router: MediaRouter, route: MediaRouter.RouteInfo) {
      emitDevices(router)
    }

    override fun onRouteChanged(router: MediaRouter, route: MediaRouter.RouteInfo) {
      emitDevices(router)
    }
  }

  override fun definition() = ModuleDefinition {
    Name("CastBridge")

    Events(EVENT_DEVICES_UPDATED)

    OnCreate {
      mainHandler.post { ensureDiscoveryAttached() }
    }

    OnActivityEntersForeground {
      mainHandler.post {
        ensureDiscoveryAttached()
        val ctx = safeContext() ?: return@post
        runCatching { emitDevices(MediaRouter.getInstance(ctx)) }
      }
    }

    OnDestroy {
      mainHandler.post { detachDiscovery() }
    }

    AsyncFunction("getDevices") { promise: Promise ->
      mainHandler.post {
        try {
          ensureDiscoveryAttached()
          val ctx = safeContext()
          if (ctx == null) {
            promise.resolve(emptyList<Map<String, Any?>>())
            return@post
          }
          promise.resolve(readFilteredDevices(MediaRouter.getInstance(ctx)))
        } catch (err: Throwable) {
          Log.w(TAG, "getDevices failed: ${err.javaClass.simpleName}")
          promise.resolve(emptyList<Map<String, Any?>>())
        }
      }
    }

    AsyncFunction("triggerActiveScan") { durationMs: Int?, promise: Promise ->
      val scanMs = (durationMs ?: DEFAULT_ACTIVE_SCAN_MS).coerceIn(2_000, 30_000).toLong()
      mainHandler.post {
        try {
          ensureDiscoveryAttached()
          startActiveScanBurst(scanMs)
          val ctx = safeContext()
          if (ctx == null) {
            promise.resolve(emptyList<Map<String, Any?>>())
            return@post
          }
          promise.resolve(readFilteredDevices(MediaRouter.getInstance(ctx)))
        } catch (err: Throwable) {
          Log.w(TAG, "triggerActiveScan failed: ${err.javaClass.simpleName}")
          promise.resolve(emptyList<Map<String, Any?>>())
        }
      }
    }

    AsyncFunction("selectDevice") { deviceId: String, targetName: String?, promise: Promise ->
      mainHandler.post {
        try {
          ensureDiscoveryAttached()
          val ctx = safeContext()
          if (ctx == null) {
            promise.resolve(mapOf("status" to "unavailable"))
            return@post
          }
          val castContext = getCastContext(ctx)
          if (castContext == null) {
            promise.resolve(mapOf("status" to "unavailable"))
            return@post
          }

          val router = MediaRouter.getInstance(ctx)
          val routesWithCandidates = buildCandidates(router)
          val picked = CastRouteFilter.pickRouteForDevice(
            routesWithCandidates.map { it.second },
            deviceId,
            targetName,
          )
          val targetRoute = picked?.let { p ->
            routesWithCandidates.firstOrNull { it.second.routeId == p.routeId }?.first
          }

          if (picked == null || targetRoute == null) {
            startActiveScanBurst(DEFAULT_ACTIVE_SCAN_MS.toLong())
            promise.resolve(mapOf("status" to "not_found"))
            return@post
          }

          val sessionManager = castContext.sessionManager
          val currentSession = sessionManager.currentCastSession
          val currentDevice = currentSession?.castDevice
          val currentDeviceId = currentDevice?.deviceId?.trim().orEmpty()
          val currentDeviceName = currentDevice?.friendlyName?.trim().orEmpty()
          val matchesCurrent = currentSession != null &&
            currentSession.isConnected &&
            (
              currentDeviceId == picked.deviceId ||
                (
                  picked.isGroup &&
                    picked.friendlyName.isNotBlank() &&
                    currentDeviceName.equals(picked.friendlyName, ignoreCase = true)
                  )
              )

          if (targetRoute.isSelected && matchesCurrent) {
            promise.resolve(
              mapOf(
                "status" to "already_connected",
                "device" to deviceToMap(currentDevice),
                "sessionId" to currentSession?.sessionId,
              )
            )
            return@post
          }

          if (targetRoute.isSelected) {
            // Stale selected route with no live connected session: MediaRouter treats
            // selectRoute(alreadySelected) as a no-op, so unselect first and re-select.
            runCatching { sessionManager.endCurrentSession(true) }
            runCatching { router.unselect(MediaRouter.UNSELECT_REASON_DISCONNECTED) }
            mainHandler.postDelayed({
              runCatching {
                val freshRoute = findRouteById(router, targetRoute.id) ?: targetRoute
                router.selectRoute(freshRoute)
              }
            }, RESELECT_DELAY_MS)
            promise.resolve(mapOf("status" to "reselecting"))
            return@post
          }

          if (currentSession != null) {
            // Switching from an existing session (especially from a single member
            // speaker into a speaker group that includes it): end the old session
            // cleanly first so Cast multizone takeover does not stall on the member.
            runCatching { sessionManager.endCurrentSession(true) }
            mainHandler.postDelayed({
              runCatching {
                val freshRoute = findRouteById(router, targetRoute.id) ?: targetRoute
                router.selectRoute(freshRoute)
              }
            }, SWITCH_DELAY_MS)
            promise.resolve(mapOf("status" to "switching"))
            return@post
          }

          router.selectRoute(targetRoute)
          promise.resolve(mapOf("status" to "selecting"))
        } catch (err: Throwable) {
          Log.w(TAG, "selectDevice failed: ${err.javaClass.simpleName}")
          promise.resolve(mapOf("status" to "error"))
        }
      }
    }

    AsyncFunction("getCurrentDevice") { promise: Promise ->
      mainHandler.post {
        try {
          val ctx = safeContext()
          val session = ctx?.let { getCastContext(it)?.sessionManager?.currentCastSession }
          val device = if (session != null && session.isConnected) session.castDevice else null
          if (device == null) {
            promise.resolve(null)
            return@post
          }
          val map = deviceToMap(device).toMutableMap()
          map["sessionId"] = session?.sessionId
          map["currentItemId"] = session?.remoteMediaClient?.mediaStatus?.currentItemId
          promise.resolve(map)
        } catch (_: Throwable) {
          promise.resolve(null)
        }
      }
    }
  }

  private fun safeContext(): Context? =
    appContext.reactContext?.applicationContext ?: appContext.reactContext

  private fun getCastContext(context: Context): CastContext? {
    return try {
      val gms = GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(context)
      if (gms != ConnectionResult.SUCCESS) return null
      CastContext.getSharedInstance(context)
    } catch (_: Throwable) {
      null
    }
  }

  private fun ensureDiscoveryAttached() {
    if (discoveryAttached) return
    val ctx = safeContext() ?: return
    val castContext = getCastContext(ctx) ?: return
    val selector: MediaRouteSelector = castContext.mergedSelector ?: return
    val router = MediaRouter.getInstance(ctx)
    router.addCallback(
      selector,
      passiveCallback,
      MediaRouter.CALLBACK_FLAG_REQUEST_DISCOVERY,
    )
    discoveryAttached = true
  }

  private fun startActiveScanBurst(durationMs: Long) {
    val ctx = safeContext() ?: return
    val castContext = getCastContext(ctx) ?: return
    val selector: MediaRouteSelector = castContext.mergedSelector ?: return
    val router = MediaRouter.getInstance(ctx)

    activeScanStopRunnable?.let { mainHandler.removeCallbacks(it) }
    if (activeScanAttached) {
      runCatching { router.removeCallback(activeScanCallback) }
      activeScanAttached = false
    }

    router.addCallback(
      selector,
      activeScanCallback,
      MediaRouter.CALLBACK_FLAG_REQUEST_DISCOVERY or MediaRouter.CALLBACK_FLAG_PERFORM_ACTIVE_SCAN,
    )
    activeScanAttached = true

    val stopper = Runnable {
      if (activeScanAttached) {
        runCatching { router.removeCallback(activeScanCallback) }
        activeScanAttached = false
      }
      activeScanStopRunnable = null
    }
    activeScanStopRunnable = stopper
    mainHandler.postDelayed(stopper, durationMs)
  }

  private fun detachDiscovery() {
    val ctx = safeContext()
    activeScanStopRunnable?.let { mainHandler.removeCallbacks(it) }
    activeScanStopRunnable = null
    if (ctx != null) {
      val router = MediaRouter.getInstance(ctx)
      if (activeScanAttached) {
        runCatching { router.removeCallback(activeScanCallback) }
      }
      if (discoveryAttached) {
        runCatching { router.removeCallback(passiveCallback) }
      }
    }
    activeScanAttached = false
    discoveryAttached = false
  }

  private fun findRouteById(router: MediaRouter, routeId: String): MediaRouter.RouteInfo? =
    router.routes.firstOrNull { it.id == routeId }

  private fun buildCandidates(router: MediaRouter): List<Pair<MediaRouter.RouteInfo, CastRouteCandidate>> {
    val out = ArrayList<Pair<MediaRouter.RouteInfo, CastRouteCandidate>>()
    for (route in router.routes) {
      val extras = route.extras ?: continue
      val device = CastDevice.getFromBundle(extras) ?: continue
      val capabilities = capabilitiesOf(device)
      val candidate = CastRouteCandidate(
        routeId = route.id.orEmpty(),
        deviceId = device.deviceId.orEmpty(),
        friendlyName = device.friendlyName.orEmpty(),
        modelName = device.modelName.orEmpty(),
        capabilities = capabilities,
        description = route.description?.toString(),
        isDefault = route.isDefault,
        isRemote = route.playbackType == MediaRouter.RouteInfo.PLAYBACK_TYPE_REMOTE,
        isSelected = route.isSelected,
        hasSessionId = extras.getString(EXTRA_SESSION_ID) != null,
      )
      out.add(route to candidate)
    }
    return out
  }

  private fun readFilteredDevices(router: MediaRouter): List<Map<String, Any?>> {
    val filtered = CastRouteFilter.filterCastDevices(buildCandidates(router).map { it.second })
    return filtered.map { c ->
      mapOf(
        "deviceId" to c.deviceId,
        "friendlyName" to c.friendlyName,
        "modelName" to c.modelName,
        "capabilities" to c.capabilities,
        "isGroup" to c.isGroup,
        "isSelected" to c.isSelected,
        "hasActiveSession" to c.hasSessionId,
      )
    }
  }

  private fun emitDevices(router: MediaRouter) {
    runCatching {
      sendEvent(EVENT_DEVICES_UPDATED, mapOf("devices" to readFilteredDevices(router)))
    }
  }

  private fun capabilitiesOf(device: CastDevice): List<String> {
    val caps = ArrayList<String>(5)
    if (device.hasCapability(CastDevice.CAPABILITY_AUDIO_IN)) caps.add("AudioIn")
    if (device.hasCapability(CastDevice.CAPABILITY_AUDIO_OUT)) caps.add("AudioOut")
    if (device.hasCapability(CastDevice.CAPABILITY_VIDEO_IN)) caps.add("VideoIn")
    if (device.hasCapability(CastDevice.CAPABILITY_VIDEO_OUT)) caps.add("VideoOut")
    if (device.hasCapability(CastDevice.CAPABILITY_MULTIZONE_GROUP)) caps.add("MultizoneGroup")
    return caps
  }

  private fun deviceToMap(device: CastDevice?): Map<String, Any?> {
    if (device == null) return emptyMap()
    return mapOf(
      "deviceId" to device.deviceId.orEmpty(),
      "friendlyName" to device.friendlyName.orEmpty(),
      "modelName" to device.modelName.orEmpty(),
      "capabilities" to capabilitiesOf(device),
    )
  }

  companion object {
    private const val TAG = "CastBridge"
    private const val EVENT_DEVICES_UPDATED = "onDevicesUpdated"
    private const val EXTRA_SESSION_ID = "com.google.android.gms.cast.EXTRA_SESSION_ID"
    private const val DEFAULT_ACTIVE_SCAN_MS = 10_000
    private const val RESELECT_DELAY_MS = 250L
    private const val SWITCH_DELAY_MS = 200L
  }
}
