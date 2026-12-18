export function fixture(name: unknown, arch: string = 'arm64') {
  const current = { version: '1.10.0', platform: 'darwin', arch, channel: 'stable' };
  switch (name) {
    case 'newer':
      return current;
    case 'older':
      return { ...current, version: '1.8.0' };
    case 'other-arch':
      return { ...current, arch: arch === 'arm64' ? 'x64' : 'arm64' };
    case 'other-channel':
      return { ...current, channel: 'beta' };
    case 'invalid':
      return { ...current, version: '1.10' };
    default:
      return null;
  }
}
