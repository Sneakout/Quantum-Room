import "server-only";

import { RoomServiceClient } from "livekit-server-sdk";

export function getRoomService() {
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  const configuredUrl = process.env.LIVEKIT_URL;
  if (!apiKey || !apiSecret || !configuredUrl) throw new Error("LiveKit administration is not configured.");
  const serviceUrl = configuredUrl.replace(/^ws:/, "http:").replace(/^wss:/, "https:");
  return new RoomServiceClient(serviceUrl, apiKey, apiSecret);
}
