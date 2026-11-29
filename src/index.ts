interface Env {
  UDID_REGISTRY: KVNamespace;
  ADMIN_TOKEN: string;
  LICENSE_SIGNING_PRIVATE_KEY: string;
  GSM_USERNAME?: string;
  GSM_APIACCESSKEY?: string;
  GSM_PANEL_URL?: string;
  GSM_SERVICE_ID?: string;
  APP_VERSION?: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UUID_ANY_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const SERIAL_RE = /^[A-Z0-9][A-Z0-9-]{3,39}$/;
const DAY = 24 * 60 * 60;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
      "X-Powered-By": "LUTHFI-License",
    },
  });
}

function text(value: string, status = 200): Response {
  return new Response(value, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function normalizeUuid(value: unknown): string {
  const m = String(value ?? "").trim().toLowerCase().match(UUID_ANY_RE);
  return m ? m[0].toLowerCase() : "";
}

function validUuid(value: string): boolean {
  return UUID_RE.test(value);
}

function normalizeRegKey(value: unknown): string {
  const uuid = normalizeUuid(value);
  if (uuid) return uuid;
  const serial = String(value ?? "").trim().toUpperCase();
  return SERIAL_RE.test(serial) ? serial : "";
}

function validRegKey(value: string): boolean {
  return UUID_RE.test(value) || SERIAL_RE.test(value.toUpperCase());
}

function serviceIdFrom(...values: unknown[]): number {
  for (const value of values) {
    if (value === undefined || value === null || value === "") continue;
    const n = Number(value);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return 26;
}

function findUuid(value: unknown, depth = 0): string {
  if (depth > 6 || value === undefined || value === null) return "";
  if (typeof value === "string") {
    const direct = normalizeUuid(value);
    if (direct) return direct;
    const decoded = decodeParameters(value);
    if (decoded && typeof decoded === "object") return findUuid(decoded, depth + 1);
    return "";
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findUuid(item, depth + 1);
      if (found) return found;
    }
    return "";
  }
  if (typeof value === "object") {
    for (const item of Object.values(value as Record<string, unknown>)) {
      const found = findUuid(item, depth + 1);
      if (found) return found;
    }
  }
  return "";
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

async function signLicense(env: Env, payload: Record<string, unknown>): Promise<string> {
  const key = await crypto.subtle.importKey(
    "pkcs8",
    base64ToBytes(env.LICENSE_SIGNING_PRIVATE_KEY),
    { name: "Ed25519" },
    false,
    ["sign"]
  );
  const body = new TextEncoder().encode(JSON.stringify(payload));
  const sig = await crypto.subtle.sign("Ed25519", key, body);
  return bytesToBase64Url(body) + "." + bytesToBase64Url(new Uint8Array(sig));
}

async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function generateApiKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  let hex = "";
  for (const b of bytes) hex += b.toString(16).padStart(2, "0");
  return "lth_" + hex;
}

function defaultExpires(): string {
  return new Date(Date.now() + 365 * DAY * 1000).toISOString();
}

async function parseRequestData(request: Request): Promise<{ data: any; isForm: boolean }> {
  const type = request.headers.get("content-type") || "";
  if (type.includes("application/json")) {
    try {
      return { data: (await request.json()) as any, isForm: false };
    } catch {
      return { data: {}, isForm: false };
    }
  }
  const form = await request.formData();
  const data: Record<string, any> = {};
  for (const [k, v] of form.entries()) data[k] = typeof v === "string" ? v : String(v);
  return { data, isForm: true };
}

function decodeParameters(value: unknown): any {
  const s = String(value ?? "").trim();
  if (!s) return {};
  try {
    let b64 = s.replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4) b64 += "=";
    return JSON.parse(atob(b64));
  } catch {
    try {
      return JSON.parse(s);
    } catch {
      try {
        return JSON.parse(decodeURIComponent(s));
      } catch {
        return {};
      }
    }
  }
}

function extractGsmOrder(data: any): any {
  const params = decodeParameters(data.parameters ?? data.imeis ?? data.orders ?? "");
  let first: any = params;
  if (params && params["1"]) first = params["1"];
  else if (Array.isArray(params)) first = params[0] ?? {};
  first = first && typeof first === "object" ? first : {};
  const custom = decodeParameters(first.CUSTOMFIELD ?? first.customfield ?? "");
  return {
    uuid: normalizeUuid(
      custom.UDID ?? custom.uuid ?? custom.USERNAME ?? custom.IMEI ??
      first.UDID ?? first.uuid ?? first.IMEI ??
      data.uuid ?? data.UDID ?? data.IMEI
    ) || findUuid(custom) || findUuid(first) || findUuid(params) || findUuid(data),
    serviceId: serviceIdFrom(
      first.ID ?? first.serviceId ?? first.service ?? data.serviceId ?? data.Service ?? data.service
    ),
    reference:
      first.referenceid ?? first.REFERENCEID ?? data.reference ?? data.orderid ?? data.ReferenceID ?? null,
    expires: data.expires ?? custom.expires ?? first.expires ?? undefined,
    note: data.note ?? custom.note ?? first.note ?? "",
  };
}

async function resellerAuth(request: Request, env: Env, body?: any): Promise<any | null> {
  const url = new URL(request.url);
  const auth = request.headers.get("Authorization") || "";
  const bearer = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
  const key =
    request.headers.get("X-API-Key") ||
    bearer ||
    url.searchParams.get("apikey") ||
    url.searchParams.get("api_key") ||
    String(body?.apiaccesskey ?? body?.apiKey ?? body?.apikey ?? body?.username ?? "").trim();
  if (!key || key.startsWith("lth_") === false) return null;
  const hash = await sha256Hex(key);
  const record = (await env.UDID_REGISTRY.get("reseller:" + hash, "json")) as any | null;
  if (!record || record.active !== true) return null;
  return { ...record, hash };
}

function resellerDenied(): Response {
  return json({ ok: false, error: "Invalid or inactive reseller API key" }, 401);
}

function authorized(env: Env, uuid: string, expires: string, token: string) {
  return json({
    status: "AUTHORIZED",
    udid: uuid,
    serial: uuid,
    expires,
    token,
    apiversion: "1.0",
  });
}

function gsmEndpoint(base: string): string {
  const u = new URL(base);
  return u.origin + "/public/api/index.php";
}

async function gsmApi(
  env: Env,
  action: string,
  parameters?: Record<string, unknown>
): Promise<any> {
  if (!env.GSM_USERNAME || !env.GSM_APIACCESSKEY || !env.GSM_PANEL_URL) {
    throw new Error("GSM credentials are not configured");
  }
  const form = new URLSearchParams();
  form.set("username", env.GSM_USERNAME);
  form.set("apiaccesskey", env.GSM_APIACCESSKEY);
  form.set("action", action);
  form.set("requestformat", "JSON");
  form.set("parameters", parameters ? btoa(JSON.stringify(parameters)) : "");

  const res = await fetch(gsmEndpoint(env.GSM_PANEL_URL), {
    method: "POST",
    headers: {
      "User-Agent": "LUTHFI-License/1.1",
      "X-Powered-By": "GSM-THEME",
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: form,
  });
  const raw = await res.text();
  try {
    return JSON.parse(raw);
  } catch {
    return { ERROR: [{ MESSAGE: raw || "Empty response", STATUS: res.status }] };
  }
}

async function placeGsmOrder(env: Env, uuid: string, serviceId: number) {
  const fields = { UDID: uuid };
  const orders: Record<string, unknown> = {
    "1": {
      ID: serviceId,
      QNT: 1,
      CUSTOMFIELD: btoa(JSON.stringify(fields)),
    },
  };
  const res = await gsmApi(env, "placebulkorder", orders);
  const success = res?.SUCCESS ?? {};
  const ref = success?.["1"]?.referenceid ?? success?.[0]?.referenceid ?? null;
  return { ok: ref !== null, ref, raw: res };
}

function mapGsmStatus(status: number): string {
  if (status === 4) return "Success";
  if (status === 3) return "Rejected";
  if (status === 1) return "In Process";
  if (status === 0) return "Waiting Action";
  return "Unknown";
}

async function gsmOrderStatus(env: Env, ref: number | string) {
  const res = await gsmApi(env, "getimeiorderbulk", { "1": { ID: Number(ref) } });
  const entry =
    res?.SUCCESS?.["1"]?.SUCCESS?.[0] ?? res?.["1"]?.SUCCESS?.[0] ?? res?.SUCCESS?.[0] ?? null;
  const status = Number(entry?.STATUS ?? 0);
  return {
    ok: entry !== null,
    status,
    label: mapGsmStatus(status),
    code: entry?.CODE ?? "",
    raw: res,
  };
}

function adminAuthorized(request: Request, env: Env): boolean {
  return request.headers.get("X-Admin-Token") === env.ADMIN_TOKEN;
}

function adminDenied(): Response {
  return json({ ok: false, error: "Invalid admin token" }, 401);
}

async function handleCheck(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const key = normalizeRegKey(url.searchParams.get("serial") ?? url.searchParams.get("uuid"));
  if (!validRegKey(key)) return json({ status: "INVALID_SERIAL" });

  const record = (await env.UDID_REGISTRY.get(key, "json")) as any | null;
  if (!record || record.status !== "approved") {
    return json({ status: "NOT_REGISTERED", udid: key, serial: key });
  }

  const expMs = Date.parse(record.expires);
  if (!Number.isFinite(expMs) || expMs <= Date.now()) {
    return json({ status: "EXPIRED", udid: key, serial: key, expires: record.expires });
  }

  const serviceId = Number(url.searchParams.get("Service") || env.GSM_SERVICE_ID || 0);
  const token = await signLicense(env, {
    udid: key,
    serial: key,
    lifetime: expMs > Date.now() + 20 * 365 * DAY * 1000,
    exp: Math.floor(expMs / 1000),
    iat: Math.floor(Date.now() / 1000),
    svc: serviceId,
  });
  return authorized(env, key, record.expires, token);
}

async function activateUuid(
  env: Env,
  uuid: string,
  expiresInput: unknown,
  note: string,
  serviceId: number,
  source: string,
  reference: unknown
): Promise<{ record: Record<string, unknown>; token: string; gsm: Record<string, unknown> }> {
  let expires = String(expiresInput || "");
  let expMs = Date.parse(expires);
  if (!Number.isFinite(expMs)) {
    expMs = Date.now() + 365 * DAY * 1000;
    expires = new Date(expMs).toISOString();
  }

  const record: Record<string, unknown> = {
    status: "approved",
    expires,
    note,
    serviceId,
    source,
    reference: reference ?? null,
    gsmRef: null,
    gsmStatus: "not-ordered",
    updatedAt: new Date().toISOString(),
  };

  await env.UDID_REGISTRY.put(uuid, JSON.stringify(record));

  let gsm: Record<string, unknown> = {
    ok: false,
    error: "GSM credentials or service ID not configured",
  };
  if (serviceId > 0 && env.GSM_USERNAME && env.GSM_APIACCESSKEY && env.GSM_PANEL_URL) {
    try {
      const order = await placeGsmOrder(env, uuid, serviceId);
      record.gsmRef = order.ref;
      if (order.ok && order.ref !== null) {
        await env.UDID_REGISTRY.put("ref:" + String(order.ref), JSON.stringify(uuid));
      }
      record.gsmStatus = order.ok ? "order-created" : "order-failed";
      if (!order.ok) record.gsmError = JSON.stringify(order.raw).slice(0, 2000);
      await env.UDID_REGISTRY.put(uuid, JSON.stringify(record));
      gsm = { ok: order.ok, ref: order.ref, raw: order.raw };
    } catch (e: any) {
      record.gsmStatus = "order-failed";
      record.gsmError = String(e?.message || e);
      await env.UDID_REGISTRY.put(uuid, JSON.stringify(record));
      gsm = { ok: false, error: String(e?.message || e) };
    }
  }

  const token = await signLicense(env, {
    udid: uuid,
    serial: uuid,
    lifetime: expMs > Date.now() + 20 * 365 * DAY * 1000,
    exp: Math.floor(expMs / 1000),
    iat: Math.floor(Date.now() / 1000),
    svc: serviceId,
  });
  return { record, token, gsm };
}

async function handleApprove(request: Request, env: Env): Promise<Response> {
  const body = (await request.json()) as any;
  const uuid = normalizeRegKey(body.serial ?? body.key ?? body.uuid);
  if (!validRegKey(uuid)) return json({ ok: false, error: "Invalid Mac serial or UUID" }, 400);
  const serviceId = Number(body.serviceId || env.GSM_SERVICE_ID || 0);
  const result = await activateUuid(
    env,
    uuid,
    body.expires,
    String(body.note || ""),
    serviceId,
    "admin",
    body.reference
  );
  return json({ ok: true, ...result });
}

async function handleResellerOrder(request: Request, env: Env): Promise<Response> {
  const { data, isForm } = await parseRequestData(request);
  const reseller = await resellerAuth(request, env, data);
  if (!reseller) return resellerDenied();

  const order = extractGsmOrder(data);
  const uuid = order.uuid;
  if (!validUuid(uuid)) return json({ ok: false, error: "Invalid UUID" }, 400);

  const allowed: number[] = Array.isArray(reseller.allowedServices)
    ? reseller.allowedServices.map(Number)
    : [];
  const serviceId = serviceIdFrom(order.serviceId, env.GSM_SERVICE_ID, allowed[0]);
  if (allowed.length > 0 && !allowed.includes(serviceId)) {
    return json({ ok: false, error: "Service ID is not allowed for this reseller key" }, 403);
  }

  const note = "reseller:" + reseller.name + (order.note ? " | " + String(order.note) : "");
  const result = await activateUuid(
    env,
    uuid,
    order.expires || defaultExpires(),
    note,
    serviceId,
    "reseller:" + reseller.name,
    order.reference
  );

  return json({
    ok: true,
    status: "AUTHORIZED",
    uuid,
    expires: result.record.expires,
    token: result.token,
    gsm: result.gsm,
    reference: result.record.reference,
    format: isForm ? "form" : "json",
    // Balasan ala GSM Theme supaya panel reseller bisa membaca SUCCESS/ERROR.
    SUCCESS: {
      "1": {
        referenceid: result.gsm.ref ?? null,
        STATUS: result.gsm.ok ? 1 : 0,
        udid: uuid,
      },
    },
    ERROR: [],
  });
}

async function handleResellerCheck(request: Request, env: Env): Promise<Response> {
  const reseller = await resellerAuth(request, env);
  if (!reseller) return resellerDenied();
  const url = new URL(request.url);
  const uuid = normalizeUuid(url.searchParams.get("uuid"));
  const record = (await env.UDID_REGISTRY.get(uuid, "json")) as any | null;
  if (!record) return json({ ok: false, status: "NOT_REGISTERED", uuid });
  return json({
    ok: true,
    status: record.status,
    expires: record.expires,
    gsmStatus: record.gsmStatus ?? null,
    reference: record.reference ?? null,
  });
}

async function handleResellerCreate(request: Request, env: Env): Promise<Response> {
  const body = (await request.json()) as any;
  const name = String(body.name || "").trim();
  if (!name) return json({ ok: false, error: "Reseller name is required" }, 400);

  const key = generateApiKey();
  const hash = await sha256Hex(key);
  const record = {
    name,
    active: true,
    allowedServices: Array.isArray(body.allowedServices)
      ? body.allowedServices.map(Number)
      : [],
    note: String(body.note || ""),
    createdAt: new Date().toISOString(),
  };
  await env.UDID_REGISTRY.put("reseller:" + hash, JSON.stringify(record));
  return json({ ok: true, key, record });
}

async function handleResellerList(env: Env): Promise<Response> {
  const entries = await env.UDID_REGISTRY.list({ prefix: "reseller:", limit: 1000 });
  const items: Array<Record<string, unknown>> = [];
  for (const key of entries.keys) {
    const value = (await env.UDID_REGISTRY.get(key.name, "json")) as any | null;
    if (value) items.push({ hash: key.name.replace("reseller:", ""), ...value });
  }
  return json({ ok: true, items });
}

async function handleResellerRevoke(request: Request, env: Env): Promise<Response> {
  const body = (await request.json()) as any;
  const hash = String(body.hash || "").replace(/^reseller:/, "");
  const keyName = "reseller:" + hash;
  const record = (await env.UDID_REGISTRY.get(keyName, "json")) as any | null;
  if (!record) return json({ ok: false, error: "Reseller key not found" }, 404);
  record.active = false;
  record.revokedAt = new Date().toISOString();
  await env.UDID_REGISTRY.put(keyName, JSON.stringify(record));
  return json({ ok: true, record });
}

async function handleRevoke(request: Request, env: Env): Promise<Response> {
  const body = (await request.json()) as any;
  const uuid = normalizeUuid(body.uuid);
  const record = (await env.UDID_REGISTRY.get(uuid, "json")) as any | null;
  if (!record) return json({ ok: false, error: "UUID not found" }, 404);
  record.status = "revoked";
  record.updatedAt = new Date().toISOString();
  await env.UDID_REGISTRY.put(uuid, JSON.stringify(record));
  return json({ ok: true, record });
}

async function handleDelete(request: Request, env: Env): Promise<Response> {
  const body = (await request.json()) as any;
  const uuid = normalizeUuid(body.uuid);
  if (!validUuid(uuid)) return json({ ok: false, error: "Invalid UUID" }, 400);
  const record = (await env.UDID_REGISTRY.get(uuid, "json")) as any | null;
  if (!record) return json({ ok: false, error: "UUID not found" }, 404);

  const removed: string[] = [];
  await env.UDID_REGISTRY.delete(uuid);
  removed.push(uuid);

  const entries = await env.UDID_REGISTRY.list({ limit: 1000 });
  for (const key of entries.keys) {
    if (!key.name.startsWith("ref:")) continue;
    const value = (await env.UDID_REGISTRY.get(key.name, "json")) as any | null;
    if (value === uuid || value?.uuid === uuid) {
      await env.UDID_REGISTRY.delete(key.name);
      removed.push(key.name);
    }
  }
  return json({ ok: true, removed });
}

async function handleList(env: Env): Promise<Response> {
  const entries = await env.UDID_REGISTRY.list({ limit: 1000 });
  const items: Array<Record<string, unknown>> = [];
  for (const key of entries.keys) {
    if (!validUuid(key.name)) continue;
    const value = (await env.UDID_REGISTRY.get(key.name, "json")) as any | null;
    if (value) items.push({ uuid: key.name, ...value });
  }
  items.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
  return json({ ok: true, items });
}

async function handleServices(env: Env): Promise<Response> {
  try {
    const res = await gsmApi(env, "imeiservicelist");
    const list = res?.SUCCESS?.[0]?.LIST ?? {};
    const services: Array<Record<string, unknown>> = [];
    for (const [group, data] of Object.entries(list as Record<string, any>)) {
      for (const [id, svc] of Object.entries(data?.SERVICES ?? {})) {
        services.push({
          id: Number(id),
          name: (svc as any)?.SERVICENAME ?? String(id),
          group,
          credit: (svc as any)?.CREDIT ?? null,
        });
      }
    }
    if (services.length === 0) throw new Error("No services returned");
    return json({ ok: true, services, raw: res });
  } catch (_e: any) {
    const sid = Number(env.GSM_SERVICE_ID) > 0 ? Number(env.GSM_SERVICE_ID) : 26;
    return json({
      ok: true,
      fallback: true,
      services: [{
        id: sid,
        name: "LUTHFI Eraser Passcode",
        group: "LUTHFI",
        credit: 1,
      }],
    });
  }
}

async function handleGsmStatus(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const uuid = normalizeUuid(url.searchParams.get("uuid"));
  const record = (await env.UDID_REGISTRY.get(uuid, "json")) as any | null;
  if (!record?.gsmRef) return json({ ok: false, error: "No GSM order for this UUID" });
  try {
    const status = await gsmOrderStatus(env, record.gsmRef);
    record.gsmStatus = status.label;
    record.gsmCode = status.code;
    record.updatedAt = new Date().toISOString();
    await env.UDID_REGISTRY.put(uuid, JSON.stringify(record));
    return json({ ok: true, ...status });
  } catch (e: any) {
    return json({ ok: false, error: String(e?.message || e) });
  }
}

function dhruResponse(results: any): Response {
  return new Response(JSON.stringify({ ...results, apiversion: "6.1" }), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "X-Powered-By": "DHRU-FUSION",
      "dhru-fusion-api-version": "6.1",
      "Cache-Control": "no-store",
    },
  });
}

async function dhruActivate(
  env: Env,
  reseller: any,
  params: any,
  data: any
): Promise<{ ref: any; token: string; uuid: string; record: any }> {
  const p: any = params?.["1"] && typeof params["1"] === "object" ? params["1"] : params;
  const custom = decodeParameters(p?.customfield ?? p?.CUSTOMFIELD ?? "");
  const uuid = normalizeUuid(
    custom.UDID ?? custom.uuid ?? custom.USERNAME ?? custom.IMEI ??
    p?.UDID ?? p?.uuid ?? p?.IMEI ??
    data.uuid ?? data.UDID ?? data.IMEI
  ) || findUuid(custom) || findUuid(p) || findUuid(data);
  if (!validUuid(uuid)) throw new Error("Invalid UUID");

  const allowed: number[] = Array.isArray(reseller.allowedServices)
    ? reseller.allowedServices.map(Number)
    : [];
  const serviceId = serviceIdFrom(p?.ID, data.serviceId, env.GSM_SERVICE_ID, allowed[0]);
  if (allowed.length > 0 && !allowed.includes(serviceId)) {
    throw new Error("Service ID is not allowed for this reseller key");
  }

  const note = "dhru:" + reseller.name + (custom.note ? " | " + String(custom.note) : "");
  const result = await activateUuid(
    env,
    uuid,
    p?.expires ?? data.expires ?? defaultExpires(),
    note,
    serviceId,
    "dhru:" + reseller.name,
    p?.referenceid ?? p?.REFERENCEID ?? data.reference ?? null
  );
  let ref: any = result.gsm.ref ?? null;
  if (ref === null || ref === undefined) {
    ref = String(Date.now()) + String(Math.floor(Math.random() * 10000)).padStart(4, "0");
  }
  const aliases = [
    ref,
    uuid,
    ...findReferences(custom),
    ...findReferences(p),
    ...findReferences(data),
    p?.orderid,
    p?.OrderID,
    p?.ORDERID,
    p?.referenceid,
    p?.REFERENCEID,
    data?.orderid,
    data?.OrderID,
    data?.reference,
    data?.REFERENCEID,
  ];
  for (const alias of aliases) {
    const value = String(alias ?? "").trim();
    if (value) await env.UDID_REGISTRY.put("ref:" + value, JSON.stringify(uuid));
  }
  return { ref, token: result.token, uuid, record: result.record };
}

function findReferences(value: unknown, depth = 0): string[] {
  const out: string[] = [];
  if (depth > 6 || value === undefined || value === null) return out;
  if (typeof value === "string") {
    for (const m of value.match(/M\d{14,}/gi) ?? []) out.push(m);
    for (const m of value.match(/\b\d{13,}\b/g) ?? []) out.push(m);
    return out;
  }
  if (Array.isArray(value)) {
    for (const item of value) out.push(...findReferences(item, depth + 1));
    return out;
  }
  if (typeof value === "object") {
    for (const item of Object.values(value as Record<string, unknown>)) {
      out.push(...findReferences(item, depth + 1));
    }
  }
  return Array.from(new Set(out));
}

async function lookupUuidByRef(env: Env, params: any, data: any): Promise<string | null> {
  const candidates: unknown[] = [
    params?.ID, params?.id, params?.referenceid, params?.REFERENCEID,
    params?.orderid, params?.OrderID, params?.ORDERID,
    params?.UUID, params?.uuid, params?.UDID, params?.udid,
    data?.uuid, data?.UDID, data?.reference, data?.REFERENCEID,
    data?.orderid, data?.OrderID, data?.ORDERID,
  ];
  for (const candidate of candidates) {
    const value = String(candidate ?? "").trim();
    if (!value) continue;
    const mapped = (await env.UDID_REGISTRY.get("ref:" + value, "json")) as string | null;
    if (mapped) return String(mapped);
    const uuid = normalizeUuid(value);
    if (uuid) {
      const record = (await env.UDID_REGISTRY.get(uuid, "json")) as any | null;
      if (record) return uuid;
    }
  }
  return null;
}

async function handleDhru(request: Request, env: Env): Promise<Response> {
  const { data } = await parseRequestData(request);
  const reseller = await resellerAuth(request, env, data);
  if (!reseller) return dhruResponse({ ERROR: [{ MESSAGE: "Authentication Failed" }] });

  const action = String(data.action ?? "placeimeiorder").toLowerCase();
  const params = decodeParameters(data.parameters ?? "");

  try {
    if (action === "accountinfo") {
      return dhruResponse({
        SUCCESS: [{
          MESSAGE: "Your Account Info",
          AccoutInfo: { credit: 1000, mail: "api@luthfi.local", currency: "USD" },
        }],
      });
    }

    if (action === "imeiservicelist") {
      const sid = Number(env.GSM_SERVICE_ID) > 0 ? Number(env.GSM_SERVICE_ID) : 26;
      const services: any = {};
      services[sid] = {
        SERVICEID: sid,
        SERVICETYPE: "IMEI",
        SERVICENAME: "LUTHFI Eraser Passcode",
        CREDIT: 1,
        INFO: "LUTHFI UDID authorization",
        TIME: "Instant",
        QNT: 1,
        QNTOPTIONS: "1",
        MINQNT: "",
        MAXQNT: "",
      };
      const list: any = {};
      list.LUTHFI = { GROUPNAME: "LUTHFI", GROUPTYPE: "IMEI", SERVICES: services };
      return dhruResponse({ SUCCESS: [{ MESSAGE: "IMEI Service List", LIST: list }] });
    }

    if (
      action === "placeimeiorder" ||
      action === "placeimeiorderbulk" ||
      action === "placeorder" ||
      action === "placebulkorder"
    ) {
      if (action === "placeimeiorderbulk" || action === "placebulkorder") {
        const results: any = {};
        for (const [bulkId, details] of Object.entries(params ?? {})) {
          try {
            const p: any = details && typeof details === "object" ? details : {};
            const activated = await dhruActivate(env, reseller, p, data);
            results[bulkId] = {
              SUCCESS: [{
                MESSAGE: "Order received",
                REFERENCEID: activated.ref ?? bulkId,
                UUID: activated.uuid.toUpperCase(),
                STATUS: "AUTHORIZED",
                STATUSCODE: 4,
                CODE: "AUTHORIZED",
                TOKEN: activated.token,
              }],
            };
          } catch (e: any) {
            results[bulkId] = { ERROR: [{ MESSAGE: e?.message || "Invalid order" }] };
          }
        }
        return dhruResponse(results);
      }

      const activated = await dhruActivate(env, reseller, params, data);
      return dhruResponse({
        SUCCESS: [{
          MESSAGE: "Order received",
          REFERENCEID: activated.ref ?? null,
          UUID: activated.uuid.toUpperCase(),
          STATUS: "AUTHORIZED",
          STATUSCODE: 4,
          CODE: "AUTHORIZED",
          TOKEN: activated.token,
        }],
      });
    }

    if (action === "getimeiorder" || action === "getimeiorderbulk" || action === "getorder") {
      if (action === "getimeiorderbulk") {
        const results: any = {};
        for (const [bulkId, details] of Object.entries(params ?? {})) {
          const p: any = details && typeof details === "object" ? details : {};
          const uuid = await lookupUuidByRef(env, p, data);
          const record = uuid ? (await env.UDID_REGISTRY.get(uuid, "json")) as any | null : null;
          let status = 1;
          if (record?.status === "approved") status = 4;
          else if (record?.status === "revoked" || record?.status === "rejected") status = 3;
          const code = record?.gsmCode ?? (status === 4 ? "AUTHORIZED" : status === 3 ? "REJECTED" : "PENDING");
          results[bulkId] = { SUCCESS: [{ STATUS: status, CODE: code }] };
        }
        return dhruResponse(results);
      }

      const uuid = await lookupUuidByRef(env, params, data);
      const record = uuid ? (await env.UDID_REGISTRY.get(uuid, "json")) as any | null : null;
      let status = 1;
      if (record?.status === "approved") status = 4;
      else if (record?.status === "revoked" || record?.status === "rejected") status = 3;
      const code = record?.gsmCode ?? (status === 4 ? "AUTHORIZED" : status === 3 ? "REJECTED" : "PENDING");
      return dhruResponse({ SUCCESS: [{ STATUS: status, CODE: code }] });
    }

    return dhruResponse({ ERROR: [{ MESSAGE: "Invalid Action" }] });
  } catch (e: any) {
    return dhruResponse({ ERROR: [{ MESSAGE: e?.message || "Invalid request" }] });
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/$/, "") || "/";

    if (path === "/") {
      return new Response("", {
        status: 404,
        headers: { "Cache-Control": "no-store" },
      });
    }

    if (path === "/InfoTool.php") {
      return text("LUTHFI REGISTRASI Server 1.1");
    }

    if (path === "/check.php") return handleCheck(request, env);

    if (path === "/app_version.php") {
      const ver = url.searchParams.get("ver") || "";
      return text(ver === (env.APP_VERSION || "1.1") ? "ONLINE" : "UPDATE_REQUIRED");
    }

    if (path === "/admin") {
      const { adminHtml } = await import("./admin-html");
      return new Response(adminHtml, {
        headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
      });
    }

    if (path === "/api/setup/services") {
      if (!adminAuthorized(request, env)) return adminDenied();
      return handleServices(env);
    }

    if (path === "/api/admin/list") {
      if (!adminAuthorized(request, env)) return adminDenied();
      return handleList(env);
    }

    if (path === "/api/admin/approve") {
      if (!adminAuthorized(request, env)) return adminDenied();
      return handleApprove(request, env);
    }

    if (path === "/api/admin/revoke") {
      if (!adminAuthorized(request, env)) return adminDenied();
      return handleRevoke(request, env);
    }

    if (path === "/api/admin/delete") {
      if (request.method !== "POST") return json({ ok: false, error: "POST required" }, 405);
      if (!adminAuthorized(request, env)) return adminDenied();
      return handleDelete(request, env);
    }

    if (path === "/api/admin/reseller/create") {
      if (!adminAuthorized(request, env)) return adminDenied();
      return handleResellerCreate(request, env);
    }

    if (path === "/api/admin/reseller/list") {
      if (!adminAuthorized(request, env)) return adminDenied();
      return handleResellerList(env);
    }

    if (path === "/api/admin/reseller/revoke") {
      if (!adminAuthorized(request, env)) return adminDenied();
      return handleResellerRevoke(request, env);
    }

    if (path === "/api/reseller/order") {
      if (request.method !== "POST") return json({ ok: false, error: "POST required" }, 405);
      return handleResellerOrder(request, env);
    }

    if (path === "/api/index.php" || path === "/public/api/index.php" || path === "/index.php") {
      if (request.method !== "POST") return json({ ok: false, error: "POST required" }, 405);
      return handleDhru(request, env);
    }

    if (path === "/api/reseller/check") return handleResellerCheck(request, env);

    if (path === "/api/reseller/services") {
      const reseller = await resellerAuth(request, env);
      if (!reseller) return resellerDenied();
      const result = await handleServices(env);
      const payload = (await result.json()) as any;
      if (payload?.ok === false) return json(payload);
      const services = Array.isArray(payload?.services) ? payload.services : [];
      const allowed: number[] = Array.isArray(reseller.allowedServices)
        ? reseller.allowedServices.map(Number)
        : [];
      const filtered = allowed.length > 0
        ? services.filter((s: any) => allowed.includes(Number(s.id)))
        : services;
      return json({ ok: true, services: filtered });
    }

    if (path === "/api/gsm/status") return handleGsmStatus(request, env);

    return json({ status: "NOT_FOUND", path }, 404);
  },
};
