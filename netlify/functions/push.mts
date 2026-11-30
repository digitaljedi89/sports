import type { Config, Context } from "@netlify/functions";
import { SIGN_IN, authUser, bad, json } from "../lib/util.mts";
import { allDevices, push, subsStore, type Device } from "../lib/push.mts";

const clean = (a: unknown) => (Array.isArray(a) ? a.filter((x) => typeof x === "string" && /^[A-Z]{2,3}$/.test(x)).slice(0, 40) : []);

export default async (req: Request, context: Context) => {
  if (req.method === "GET") return json({ publicKey: Netlify.env.get("VAPID_PUBLIC_KEY") || null });
  if (!(await authUser(req))) return bad(SIGN_IN, 401);
  let body: any;
  try { body = await req.json(); } catch { return bad("bad json"); }
  const id = String(body.deviceId || "");
  if (!/^[a-z0-9-]{8,64}$/i.test(id)) return bad("bad device id");
  const store = subsStore();

  if (body.action === "save") {
    const sub = body.sub;
    if (!sub || typeof sub.endpoint !== "string" || !/^https:\/\//.test(sub.endpoint)) return bad("bad subscription");
    const p = body.prefs || {};
    const dev: Device = {
      id,
      nick: typeof body.nick === "string" ? body.nick.slice(0, 24) : undefined,
      nhl: clean(body.nhl),
      cfl: clean(body.cfl),
      prefs: { goals: p.goals !== false, start: p.start !== false, final: p.final !== false, close: p.close !== false, pool: p.pool !== false, chat: p.chat !== false, trades: p.trades !== false },
      sub,
      updated: Date.now(),
    };
    await store.setJSON(id, dev);
    return json({ ok: true });
  }

  if (body.action === "remove") {
    await store.delete(id);
    return json({ ok: true });
  }

  if (body.action === "chat") {
    const text = String(body.text || "").slice(0, 160), nick = String(body.nick || "Someone").slice(0, 24), label = String(body.label || "Group chat").slice(0, 40);
    const room = String(body.room || "general").replace(/[^a-z0-9-]/gi, "").slice(0, 40);
    if (!text) return bad("empty");
    const devs = (await allDevices()).filter((d) => d.id !== id && d.prefs?.chat !== false);
    await Promise.allSettled(devs.map((d) => push(d, { title: `${nick} · ${label}`, body: text, tag: `chat-${room}`, url: `/#chat/${room}` })));
    return json({ ok: true, sent: devs.length });
  }

  if (body.action === "test") {
    const dev = (await store.get(id, { type: "json" })) as Device | null;
    if (!dev) return bad("not subscribed on this device", 404);
    const ok = await push(dev, { title: "You're all set 🏒", body: "Alerts for your teams will land here.", tag: "test", url: "/" });
    return ok ? json({ ok: true }) : bad("push service rejected it", 502);
  }

  return bad("unknown action");
};

export const config: Config = { path: "/api/push", method: ["GET", "POST"] };
