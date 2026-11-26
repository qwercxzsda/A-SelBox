import { Alert } from "@mantine/core";
import { useBrowserOnline } from "./use-browser-online.ts";

export function ConnectionStatus() {
  const online = useBrowserOnline();
  if (online) return null;
  return (
    <Alert color="orange" title="Offline" role="status" mb="md">
      Data updates after reconnecting.
    </Alert>
  );
}
