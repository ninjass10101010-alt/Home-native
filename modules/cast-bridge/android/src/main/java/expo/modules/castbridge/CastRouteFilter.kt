package expo.modules.castbridge

internal data class CastRouteCandidate(
  val routeId: String,
  val deviceId: String,
  val friendlyName: String,
  val modelName: String,
  val capabilities: List<String>,
  val description: String?,
  val isDefault: Boolean,
  val isRemote: Boolean,
  val isSelected: Boolean,
  val hasSessionId: Boolean,
) {
  val isGroup: Boolean
    get() = capabilities.contains("MultizoneGroup") ||
      modelName.contains("group", ignoreCase = true)

  val isMultizoneMember: Boolean
    get() = description == MULTIZONE_MEMBER_DESCRIPTION

  companion object {
    const val MULTIZONE_MEMBER_DESCRIPTION = "Google Cast Multizone Member"
  }
}

/**
 * Pure MediaRouter route filter & deduplicator for Cast devices and speaker groups.
 *
 * Fixes three bugs in `react-native-google-cast`'s `RNGCDiscoveryManager.getDevices()`:
 * 1. Null-safe check on `routeInfo.description` (avoids NPE aborting the route loop).
 * 2. Never drops a speaker group (`MultizoneGroup`, e.g. "Downstairs") or active
 *    device solely because `com.google.android.gms.cast.EXTRA_SESSION_ID` is present
 *    in its route extras — instead deduplicates by `deviceId` (and group `friendlyName`)
 *    preferring the clean base route when both base and session shadow routes exist.
 * 3. Deterministic group-first alphabetical ordering.
 */
internal object CastRouteFilter {

  fun isSelectableCastRoute(candidate: CastRouteCandidate): Boolean {
    if (candidate.deviceId.isBlank()) return false
    if (candidate.friendlyName.trim().isBlank()) return false
    if (candidate.isDefault) return false
    if (!candidate.isRemote) return false
    if (candidate.isMultizoneMember) return false
    return true
  }

  /**
   * Scores route preference when multiple MediaRouter routes represent the same
   * Cast device or speaker group (higher wins).
   */
  private fun routeRank(candidate: CastRouteCandidate): Int {
    var score = 0
    if (!candidate.hasSessionId) score += 10
    if (candidate.isGroup) score += 4
    if (candidate.isSelected) score += 2
    return score
  }

  fun filterCastDevices(candidates: List<CastRouteCandidate>): List<CastRouteCandidate> {
    val byDeviceId = LinkedHashMap<String, CastRouteCandidate>()
    for (candidate in candidates) {
      if (!isSelectableCastRoute(candidate)) continue
      val key = candidate.deviceId.trim()
      val existing = byDeviceId[key]
      if (existing == null || routeRank(candidate) > routeRank(existing)) {
        byDeviceId[key] = candidate
      }
    }

    // Speaker groups can occasionally appear under two distinct deviceIds when
    // Play Services advertises both a base group route and a session shadow route
    // with the same friendlyName. Keep the highest-ranked group route per name.
    val deduped = ArrayList<CastRouteCandidate>(byDeviceId.size)
    val bestGroupByName = LinkedHashMap<String, CastRouteCandidate>()
    for (item in byDeviceId.values) {
      if (item.isGroup) {
        val nameKey = item.friendlyName.trim().lowercase()
        val prev = bestGroupByName[nameKey]
        if (prev == null || routeRank(item) > routeRank(prev)) {
          bestGroupByName[nameKey] = item
        }
      } else {
        deduped.add(item)
      }
    }
    deduped.addAll(bestGroupByName.values)

    return deduped.sortedWith(
      compareBy<CastRouteCandidate>(
        { if (it.isGroup) 0 else 1 },
        { it.friendlyName.trim().lowercase() },
      )
    )
  }

  fun pickRouteForDevice(
    candidates: List<CastRouteCandidate>,
    targetDeviceId: String,
    targetName: String? = null,
  ): CastRouteCandidate? {
    val trimmedId = targetDeviceId.trim()
    val selectable = candidates.filter { isSelectableCastRoute(it) }
    val byId = selectable
      .filter { it.deviceId.trim() == trimmedId }
      .maxByOrNull { routeRank(it) }
    if (byId != null) return byId

    val normalizedName = targetName?.trim()?.lowercase().orEmpty()
    if (normalizedName.isEmpty()) return null
    return selectable
      .filter { it.friendlyName.trim().lowercase() == normalizedName }
      .maxByOrNull { routeRank(it) }
  }
}
