export interface RunOptions {
  name: string;
  image: string;
  network?: string;
  alias?: string;
  publish?: { host: string; containerPort: number };
  environment?: Record<string, string>;
  volume?: { name: string; destination: string };
}

export const networkName = (run: string) => `${run}-network`;
export const volumeName = (run: string) => `${run}-data`;

export function gatewayOptions(run: string): RunOptions {
  return {
    name: `${run}-gateway`,
    image: `${run}-gateway:latest`,
  };
}

export function policyOptions(run: string): RunOptions {
  return {
    name: `${run}-policy`,
    image: `${run}-policy:latest`,
  };
}
