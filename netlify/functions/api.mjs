import { getStore } from "@netlify/blobs";

export const config = { path: "/api/*" };

const store = () => getStore("gift-events");
const rid = (n = 10) => crypto.randomUUID().replace(/-/g, "").slice(0, n);
const json = (d, s = 200) =>
  new Response(JSON.stringify(d), { status: s, headers: { "content-type": "application/json" } });
const load = (id) => store().get("ev-" + id, { type: "json", consistency: "strong" });
const save = (id, ev) => store().setJSON("ev-" + id, ev);

export default async (req) => {
  const url = new URL(req.url);
  const route = url.pathname.replace(/^\/api\//, "");
  const q = url.searchParams;
  const body = req.method === "POST" ? await req.json().catch(() => ({})) : {};

  if (route === "create" && req.method === "POST") {
    const title = String(body.title || "瀝添二七年度秘密送禮大會").slice(0, 40);
    const id = rid(8), adminKey = rid(16);
    await save(id, { title, adminKey, drawn: false, people: [], pairs: {} });
    return json({ eventId: id, adminKey });
  }

  const eid = body.e || q.get("e");
  const ev = eid && (await load(eid));
  if (!ev) return json({ error: "找不到此活動" }, 404);

  const isAdmin = (k) => k && k === ev.adminKey;

  if (route === "event") {
    return json({ title: ev.title, count: ev.people.length, drawn: ev.drawn });
  }

  if (route === "join" && req.method === "POST") {
    if (ev.drawn) return json({ error: "已經抽籤,不能再加入" }, 400);
    const name = String(body.name || "").trim().slice(0, 20);
    const hints = (body.hints || []).map((h) => String(h || "").trim().slice(0, 40));
    if (!name) return json({ error: "請填寫名字" }, 400);
    if (hints.length !== 3 || hints.some((h) => !h)) return json({ error: "3個提示都要填滿" }, 400);
    if (ev.people.some((p) => p.name === name)) return json({ error: "已有同名參加者,請加暱稱" }, 400);
    const p = { id: rid(6), token: rid(16), name, hints };
    ev.people.push(p);
    await save(eid, ev);
    return json({ token: p.token });
  }

  if (route === "admin") {
    if (!isAdmin(q.get("a"))) return json({ error: "無權限" }, 403);
    return json({
      title: ev.title,
      drawn: ev.drawn,
      people: ev.people.map((p) => ({ id: p.id, name: p.name, viewed: !!p.viewedAt })),
    });
  }

  // 主辦人:取得單一參加者專屬連結用 token(按需要先取)
  if (route === "link") {
    if (!isAdmin(q.get("a"))) return json({ error: "無權限" }, 403);
    const p = ev.people.find((x) => x.id === q.get("id"));
    if (!p) return json({ error: "找不到參加者" }, 404);
    return json({ token: p.token });
  }

  // 主辦人:配對結果(只有名字,無提示、無代號)
  if (route === "results") {
    if (!isAdmin(q.get("a"))) return json({ error: "無權限" }, 403);
    if (!ev.drawn) return json({ error: "未抽籤" }, 400);
    const byId = Object.fromEntries(ev.people.map((p) => [p.id, p.name]));
    return json({
      pairs: ev.people.map((p) => ({ giver: p.name, receiver: byId[ev.pairs[p.id]] })),
    });
  }

  if (route === "remove" && req.method === "POST") {
    if (!isAdmin(body.a)) return json({ error: "無權限" }, 403);
    if (ev.drawn) return json({ error: "已抽籤,請先重置" }, 400);
    ev.people = ev.people.filter((p) => p.id !== body.id);
    await save(eid, ev);
    return json({ ok: true });
  }

  if (route === "draw" && req.method === "POST") {
    if (!isAdmin(body.a)) return json({ error: "無權限" }, 403);
    if (ev.people.length < 2) return json({ error: "最少需要 2 位參加者" }, 400);
    const ids = ev.people.map((p) => p.id);
    for (let i = ids.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [ids[i], ids[j]] = [ids[j], ids[i]];
    }
    ev.pairs = {};
    ids.forEach((id, i) => (ev.pairs[id] = ids[(i + 1) % ids.length]));
    ev.drawn = true;
    ev.people.forEach((p) => delete p.viewedAt);
    await save(eid, ev);
    return json({ ok: true });
  }

  if (route === "reset" && req.method === "POST") {
    if (!isAdmin(body.a)) return json({ error: "無權限" }, 403);
    ev.drawn = false;
    ev.pairs = {};
    await save(eid, ev);
    return json({ ok: true });
  }

  if (route === "me") {
    const me = ev.people.find((p) => p.token === q.get("t"));
    if (!me) return json({ error: "無效連結" }, 403);
    if (!ev.drawn) return json({ title: ev.title, name: me.name, hints: me.hints, drawn: false });
    if (!me.viewedAt) {
      me.viewedAt = new Date().toISOString();
      await save(eid, ev);
    }
    const r = ev.people.find((p) => p.id === ev.pairs[me.id]);
    return json({
      title: ev.title, name: me.name, hints: me.hints, drawn: true,
      receiver: { name: r.name, hints: r.hints },
    });
  }

  return json({ error: "Not found" }, 404);
};
