import {
  getCastDevices,
  getCurrentCastDevice,
  isCastBridgeAvailable,
  selectCastDevice,
  subscribeCastDevices,
  triggerActiveCastScan,
} from "./index";

jest.unmock("./index");

const ExpoModulesCore = jest.requireMock("expo-modules-core");

const native = {
  getDevices: jest.fn(),
  triggerActiveScan: jest.fn(),
  selectDevice: jest.fn(),
  getCurrentDevice: jest.fn(),
  addListener: jest.fn(),
};

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .spyOn(ExpoModulesCore, "requireNativeModule")
    .mockReturnValue(native as never);
});

describe("cast-bridge JS wrapper", () => {
  it("sanitizes discovered devices including speaker groups with active sessions", async () => {
    native.getDevices.mockResolvedValue([
      {
        deviceId: "grp-downstairs",
        friendlyName: "Downstairs",
        modelName: "Google Cast Group",
        capabilities: ["AudioOut", "MultizoneGroup"],
        isGroup: true,
        hasActiveSession: true,
      },
      { deviceId: "", friendlyName: "Broken" },
    ]);

    expect(isCastBridgeAvailable()).toBe(true);
    const list = await getCastDevices();
    expect(list).toEqual([
      {
        deviceId: "grp-downstairs",
        friendlyName: "Downstairs",
        modelName: "Google Cast Group",
        capabilities: ["AudioOut", "MultizoneGroup"],
        isGroup: true,
        isSelected: undefined,
        hasActiveSession: true,
      },
    ]);
  });

  it("triggers an active scan burst and forwards duration", async () => {
    native.triggerActiveScan.mockResolvedValue([
      { deviceId: "grp-1", friendlyName: "Downstairs", capabilities: ["MultizoneGroup"] },
    ]);
    const list = await triggerActiveCastScan(8000);
    expect(native.triggerActiveScan).toHaveBeenCalledWith(8000);
    expect(list).toHaveLength(1);
    expect(list?.[0].friendlyName).toBe("Downstairs");
  });

  it("returns null gracefully when native module is absent (web/non-Android)", async () => {
    jest.spyOn(ExpoModulesCore, "requireNativeModule").mockImplementation(() => {
      throw new Error("Module not found");
    });

    expect(isCastBridgeAvailable()).toBe(false);
    await expect(getCastDevices()).resolves.toBeNull();
    await expect(triggerActiveCastScan()).resolves.toBeNull();
    await expect(selectCastDevice("grp-1", "Downstairs")).resolves.toBeNull();
    await expect(getCurrentCastDevice()).resolves.toBeNull();
    expect(subscribeCastDevices(() => {})).toEqual(expect.any(Function));
  });

  it("forwards selectDevice and subscribes to live device updates", async () => {
    native.selectDevice.mockResolvedValue({ status: "switching" });
    const result = await selectCastDevice("grp-downstairs", "Downstairs");
    expect(native.selectDevice).toHaveBeenCalledWith("grp-downstairs", "Downstairs");
    expect(result).toEqual({ status: "switching" });

    const remove = jest.fn();
    const listeners: ((payload: { devices?: unknown[] }) => void)[] = [];
    native.addListener.mockImplementation((_evt: string, cb: (p: { devices?: unknown[] }) => void) => {
      listeners.push(cb);
      return { remove };
    });

    const received: unknown[] = [];
    const unsub = subscribeCastDevices((devices) => received.push(devices));
    listeners[0]?.({ devices: [{ deviceId: "grp-downstairs", friendlyName: "Downstairs" }] });
    expect(received).toHaveLength(1);
    unsub();
    expect(remove).toHaveBeenCalledTimes(1);
  });
});
