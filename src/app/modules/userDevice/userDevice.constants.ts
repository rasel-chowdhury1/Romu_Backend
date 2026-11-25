export const DEVICE_PLATFORMS = ['ios', 'android'] as const;

export type DevicePlatform = (typeof DEVICE_PLATFORMS)[number];
