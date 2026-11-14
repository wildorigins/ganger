import { Redirect, useLocalSearchParams, type Href } from "expo-router";

// Connections and Network moved into Settings; old links still land on them.
export default function MovedNetworkRoute() {
  const params = useLocalSearchParams<{ host?: string }>();
  const host = typeof params.host === "string" ? params.host : null;
  const href = (
    host ? `/settings/network?host=${encodeURIComponent(host)}` : "/settings/network"
  ) as Href;
  return <Redirect href={href} />;
}
