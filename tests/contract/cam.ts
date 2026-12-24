// Fixed list of codes for the camera as a scanner.
export const families: Record<string, string[]> = {
  // CameraFault in src/lib/camera.ts
  'cam.err_': ['none', 'refused', 'busy', 'insecure', 'reader'],
}
