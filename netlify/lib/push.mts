import { getStore } from "@netlify/blobs";
import { sendNotification, setVapidDetails } from "web-push";

export type Prefs = { goals: boolean; start: boolean; final: boolean; close: boolean; pool: boolean; chat?: boolean; trades?: boolean };
export type Device = {
  id: string;
  nick?: string;
  nhl: string[];
  cfl: string[];
  prefs: Prefs;
  sub: any; // PushSubscription JSON
  updated: number;
};

export const subsStore = () => getStore({ name: "subs", consistency: "strong" });

let ready = false;
function init() {
  if (ready) return;
  setVapidDetails("https://darkmatterlabs.ca", Netlify.env.get("VAPID_PUBLIC_KEY")!, Netlify.env.get("VAPID_PRIVATE_KEY")!);
  ready = true;
}

export async function allDevices(): Promise<Device[]> {
  const store = subsStore();
  const { blobs } = await store.list();
  const out = await Promise.all(blobs.map((b) => store.get(b.key, { type: "json" }).catch(() => null)));
  return out.filter(Boolean) as Device[];
}

/** payload: { title, body, tag?, url? } */
export async function push(dev: Device, payload: Record<string, unknown>) {
  init();
  try {
    await sendNotification(dev.sub, JSON.stringify(payload), { TTL: 600, urgency: "high" });
    return true;
  } catch (e: any) {
    if (e?.statusCode === 404 || e?.statusCode === 410) await subsStore().delete(dev.id).catch(() => {});
    console.log("push failed", dev.id, e?.statusCode, e?.body);
    return false;
  }
}
