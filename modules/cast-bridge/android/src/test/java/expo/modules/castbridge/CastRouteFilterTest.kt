package expo.modules.castbridge

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class CastRouteFilterTest {

  private fun route(
    routeId: String,
    deviceId: String,
    friendlyName: String,
    modelName: String = "Nest Audio",
    capabilities: List<String> = listOf("AudioOut"),
    description: String? = "Google Cast",
    isDefault: Boolean = false,
    isRemote: Boolean = true,
    isSelected: Boolean = false,
    hasSessionId: Boolean = false,
  ) = CastRouteCandidate(
    routeId = routeId,
    deviceId = deviceId,
    friendlyName = friendlyName,
    modelName = modelName,
    capabilities = capabilities,
    description = description,
    isDefault = isDefault,
    isRemote = isRemote,
    isSelected = isSelected,
    hasSessionId = hasSessionId,
  )

  @Test
  fun `keeps Downstairs speaker group even when EXTRA_SESSION_ID is present`() {
    val routes = listOf(
      route(
        routeId = "r-group-session",
        deviceId = "grp-downstairs",
        friendlyName = "Downstairs",
        modelName = "Google Cast Group",
        capabilities = listOf("AudioOut", "MultizoneGroup"),
        hasSessionId = true,
      ),
      route(
        routeId = "r-kitchen",
        deviceId = "spk-kitchen",
        friendlyName = "Kitchen",
      ),
    )

    val result = CastRouteFilter.filterCastDevices(routes)
    assertEquals(2, result.size)
    assertEquals("grp-downstairs", result[0].deviceId)
    assertEquals("Downstairs", result[0].friendlyName)
    assertEquals("spk-kitchen", result[1].deviceId)
  }

  @Test
  fun `deduplicates base and session shadow routes preferring the clean non-session route`() {
    val routes = listOf(
      route(
        routeId = "r-shadow",
        deviceId = "grp-downstairs",
        friendlyName = "Downstairs",
        modelName = "Google Cast Group",
        capabilities = listOf("AudioOut", "MultizoneGroup"),
        hasSessionId = true,
      ),
      route(
        routeId = "r-base",
        deviceId = "grp-downstairs",
        friendlyName = "Downstairs",
        modelName = "Google Cast Group",
        capabilities = listOf("AudioOut", "MultizoneGroup"),
        hasSessionId = false,
      ),
    )

    val result = CastRouteFilter.filterCastDevices(routes)
    assertEquals(1, result.size)
    assertEquals("r-base", result[0].routeId)
  }

  @Test
  fun `tolerates null route descriptions and skips default, local, and multizone member routes`() {
    val routes = listOf(
      route(routeId = "r-null-desc", deviceId = "spk-1", friendlyName = "Living Room", description = null),
      route(routeId = "r-default", deviceId = "spk-def", friendlyName = "Tablet", isDefault = true),
      route(routeId = "r-local", deviceId = "spk-loc", friendlyName = "Bluetooth", isRemote = false),
      route(
        routeId = "r-member",
        deviceId = "grp-downstairs",
        friendlyName = "Kitchen",
        description = CastRouteCandidate.MULTIZONE_MEMBER_DESCRIPTION,
      ),
    )

    val result = CastRouteFilter.filterCastDevices(routes)
    assertEquals(1, result.size)
    assertEquals("spk-1", result[0].deviceId)
  }

  @Test
  fun `pickRouteForDevice ignores multizone member routes and falls back to friendlyName when group id rotates`() {
    val routes = listOf(
      route(
        routeId = "r-member",
        deviceId = "grp-downstairs-old",
        friendlyName = "Downstairs",
        description = CastRouteCandidate.MULTIZONE_MEMBER_DESCRIPTION,
      ),
      route(
        routeId = "r-group-new",
        deviceId = "grp-downstairs-new",
        friendlyName = "Downstairs",
        modelName = "Google Cast Group",
        capabilities = listOf("AudioOut", "MultizoneGroup"),
      ),
    )

    val picked = CastRouteFilter.pickRouteForDevice(routes, "grp-downstairs-old", "Downstairs")
    assertNotNull(picked)
    assertEquals("r-group-new", picked?.routeId)

    val missing = CastRouteFilter.pickRouteForDevice(routes, "unknown", "Upstairs")
    assertNull(missing)
  }
}
