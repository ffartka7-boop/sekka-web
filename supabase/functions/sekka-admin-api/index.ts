import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
const GOOGLE_WEB_CLIENT_ID = "221569334518-f45k8ee8bnebi2fmuqtrjerira08al6q.apps.googleusercontent.com";
const OWNER_EMAIL_HASHES = new Set([
  "b524d9c16d5b243343f38fc0cc23ba5d56293a0dccd8a4ea37899a6615d96d18"
]);
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, x-client-info",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8"
};
function jsonResp(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: CORS_HEADERS
  });
}
async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash)).map((b)=>b.toString(16).padStart(2, "0")).join("");
}
function getAdminClient() {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  return createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false
    }
  });
}
const WEB_SESSION_TTL_MS = 30 * 86400 * 1000;
function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function fromBase64Url(str: string): Uint8Array {
  const b64 = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
async function getWebSessionHmacKey(): Promise<CryptoKey | null> {
  const rawSecret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!rawSecret) return null;
  const keyBytes = new TextEncoder().encode(`sekka-web-session-v1:${rawSecret}`);
  return await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}
async function issueWebSessionToken(email: string, name: string, picture: string) {
  const key = await getWebSessionHmacKey();
  if (!key) return { sessionToken: "", sessionExp: 0 };
  const now = Date.now();
  const exp = now + WEB_SESSION_TTL_MS;
  const payload = { v: 1, email, name, picture, iat: now, exp };
  const payloadB64 = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const sigBuf = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`skw1.${payloadB64}`)
  );
  const sigB64 = toBase64Url(new Uint8Array(sigBuf));
  return {
    sessionToken: `skw1.${payloadB64}.${sigB64}`,
    sessionExp: exp
  };
}
async function verifyWebSessionToken(token: string) {
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "skw1" || !parts[1] || !parts[2]) {
    return { ok: false, error: "INVALID_SESSION_TOKEN_FORMAT" };
  }
  const key = await getWebSessionHmacKey();
  if (!key) return { ok: false, error: "SERVER_KEY_UNAVAILABLE" };
  try {
    const sigBytes = fromBase64Url(parts[2]);
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      sigBytes,
      new TextEncoder().encode(`skw1.${parts[1]}`)
    );
    if (!valid) return { ok: false, error: "INVALID_SESSION_SIGNATURE" };
    const payloadJson = new TextDecoder().decode(fromBase64Url(parts[1]));
    const payload = JSON.parse(payloadJson);
    const email = String(payload?.email || "").trim().toLowerCase();
    const exp = Number(payload?.exp || 0);
    const iat = Number(payload?.iat || 0);
    if (payload?.v !== 1 || !email || !exp) {
      return { ok: false, error: "INVALID_SESSION_PAYLOAD" };
    }
    if (exp < Date.now()) {
      return { ok: false, error: "SESSION_TOKEN_EXPIRED" };
    }
    return {
      ok: true,
      email,
      name: String(payload?.name || email.split("@")[0]),
      picture: String(payload?.picture || ""),
      iat,
      exp
    };
  } catch (_) {
    return { ok: false, error: "MALFORMED_SESSION_TOKEN" };
  }
}
async function verifyGoogleAdmin(req, sb) {
  const authHeader = req.headers.get("authorization") || req.headers.get("Authorization") || "";
  const bearerToken = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!bearerToken || bearerToken.split(".").length !== 3) {
    return {
      ok: false,
      status: 401,
      error: "MISSING_OR_INVALID_TOKEN"
    };
  }
  let email = "";
  let name = "";
  let picture = "";
  let tokenIssuedAtMs = Date.now();
  if (bearerToken.startsWith("skw1.")) {
    const verifiedSession = await verifyWebSessionToken(bearerToken);
    if (!verifiedSession.ok) {
      return {
        ok: false,
        status: 401,
        error: verifiedSession.error
      };
    }
    email = verifiedSession.email;
    name = verifiedSession.name;
    picture = verifiedSession.picture;
    tokenIssuedAtMs = verifiedSession.iat || 0;
  } else {
    const verifyRes = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(bearerToken)}`);
    if (!verifyRes.ok) {
      return {
        ok: false,
        status: 401,
        error: "GOOGLE_TOKEN_VERIFICATION_FAILED"
      };
    }
    const info = await verifyRes.json();
    if (!info || info.aud !== GOOGLE_WEB_CLIENT_ID) {
      return {
        ok: false,
        status: 401,
        error: "GOOGLE_TOKEN_AUD_MISMATCH"
      };
    }
    const verified = info.email_verified === true || info.email_verified === "true";
    if (!verified || !info.email) {
      return {
        ok: false,
        status: 401,
        error: "EMAIL_NOT_VERIFIED"
      };
    }
    if (info.exp && Number(info.exp) * 1000 < Date.now()) {
      return {
        ok: false,
        status: 401,
        error: "TOKEN_EXPIRED"
      };
    }
    email = String(info.email).trim().toLowerCase();
    name = String(info.name || email.split("@")[0]);
    picture = String(info.picture || "");
    tokenIssuedAtMs = info.iat ? Number(info.iat) * 1000 : Date.now();
  }
  const emailHash = await sha256Hex(email);
  const isPlatformOwner = OWNER_EMAIL_HASHES.has(emailHash);
  if (!isPlatformOwner) {
    try {
      const { data: profRows } = await sb.from("profiles").select("is_banned, force_logout_after").ilike("email", email).limit(5);
      if (Array.isArray(profRows) && profRows.length > 0) {
        if (profRows.some((p)=>Boolean(p?.is_banned))) {
          return {
            ok: false,
            status: 401,
            error: "ACCOUNT_BANNED"
          };
        }
        const forcedAt = profRows
          .map((p)=>p?.force_logout_after ? Date.parse(String(p.force_logout_after)) : 0)
          .filter((ts)=>Number.isFinite(ts) && ts > 0);
        if (forcedAt.length > 0 && tokenIssuedAtMs > 0 && Math.max(...forcedAt) > tokenIssuedAtMs + 2000) {
          return {
            ok: false,
            status: 401,
            error: "SESSION_REVOKED"
          };
        }
      }
    } catch (_) {}
  }
  if (isPlatformOwner) {
    const minted = await issueWebSessionToken(email, name, picture);
    return {
      ok: true,
      ...minted,
      me: {
        email,
        name,
        picture,
        isOwner: true,
        canAccessAdmin: true,
        roleLabel: "مالك المنصة",
        permissions: [
          "ALL"
        ]
      }
    };
  }
  const { data: adm } = await sb.from("platform_admins").select("*").ilike("email", email).eq("is_active", true).maybeSingle();
  if (adm) {
    const resolvedName = adm.display_name || name;
    const minted = await issueWebSessionToken(email, resolvedName, picture);
    return {
      ok: true,
      ...minted,
      me: {
        email,
        name: resolvedName,
        picture,
        isOwner: false,
        canAccessAdmin: true,
        roleLabel: adm.role_label || "مشرف معتمد",
        permissions: Array.isArray(adm.permissions) ? adm.permissions : [
          "overview",
          "map",
          "couriers",
          "partners"
        ]
      }
    };
  }
  const minted = await issueWebSessionToken(email, name, picture);
  return {
    ok: true,
    ...minted,
    me: {
      email,
      name,
      picture,
      isOwner: false,
      canAccessAdmin: false,
      roleLabel: "مستخدم",
      permissions: []
    }
  };
}
async function batchSignUrls(sb, bucket, paths, ttlSeconds = 3600) {
  const map = new Map();
  const unique = Array.from(new Set(paths.map((p)=>String(p || "").trim()).filter(Boolean)));
  if (!unique.length) return map;
  const normalizedPairs = unique.map((raw)=>({
      raw,
      clean: raw.startsWith(bucket + "/") ? raw.slice(bucket.length + 1) : raw
    }));
  const { data, error } = await sb.storage.from(bucket).createSignedUrls(normalizedPairs.map((p)=>p.clean), ttlSeconds);
  if (!error && Array.isArray(data)) {
    data.forEach((item, idx)=>{
      if (item?.signedUrl) {
        map.set(normalizedPairs[idx].raw, item.signedUrl);
        map.set(normalizedPairs[idx].clean, item.signedUrl);
      }
    });
  }
  return map;
}
function timingSafeEqualStr(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  if (ea.length !== eb.length || ea.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < ea.length; i++) diff |= ea[i] ^ eb[i];
  return diff === 0;
}
function normalizeBucketPath(bucket: string, rawPath: string): string {
  const trimmed = String(rawPath || "").trim().replace(/^\/+/, "");
  return trimmed.startsWith(bucket + "/") ? trimmed.slice(bucket.length + 1) : trimmed;
}
async function runDeliveryProofsCleanup(sb, retentionDays = 3, triggerSource = "scheduled_cron", actor = null) {
  const days = Math.max(1, Math.min(30, Number(retentionDays || 3) || 3));
  const cutoffIso = new Date(Date.now() - days * 86400 * 1000).toISOString();
  const nowIso = new Date().toISOString();
  const [expiredObjectsRes, pickupOrdersRes, deliveryOrdersRes] = await Promise.all([
    sb.rpc("admin_list_expired_delivery_proofs", {
      p_retention_days: days
    }),
    sb.from("delivery_orders").select("id, pickup_proof_photo_path, pickup_proof_uploaded_at, picked_up_at, created_at").not("pickup_proof_photo_path", "is", null).limit(500),
    sb.from("delivery_orders").select("id, delivery_proof_photo_path, delivery_proof_uploaded_at, delivered_at, created_at").not("delivery_proof_photo_path", "is", null).limit(500)
  ]);
  const expiredObjects = Array.isArray(expiredObjectsRes?.data) ? expiredObjectsRes.data : [];
  const expiredPathSet = new Set();
  let freedBytes = 0;
  for (const obj of expiredObjects){
    const clean = normalizeBucketPath("delivery-proofs", obj.object_name);
    if (clean) {
      expiredPathSet.add(clean);
      freedBytes += Number(obj.size_bytes || 0);
    }
  }
  const cutoffMs = new Date(cutoffIso).getTime();
  const expiredPickupOrderIds = [];
  for (const row of pickupOrdersRes?.data || []){
    const clean = normalizeBucketPath("delivery-proofs", row.pickup_proof_photo_path);
    const ts = new Date(row.pickup_proof_uploaded_at || row.picked_up_at || row.created_at || 0).getTime();
    if ((clean && expiredPathSet.has(clean)) || (ts > 0 && ts <= cutoffMs)) {
      expiredPickupOrderIds.push(row.id);
      if (clean) expiredPathSet.add(clean);
    }
  }
  const expiredDeliveryOrderIds = [];
  for (const row of deliveryOrdersRes?.data || []){
    const clean = normalizeBucketPath("delivery-proofs", row.delivery_proof_photo_path);
    const ts = new Date(row.delivery_proof_uploaded_at || row.delivered_at || row.created_at || 0).getTime();
    if ((clean && expiredPathSet.has(clean)) || (ts > 0 && ts <= cutoffMs)) {
      expiredDeliveryOrderIds.push(row.id);
      if (clean) expiredPathSet.add(clean);
    }
  }
  const pathsToDelete = Array.from(expiredPathSet);
  let deletedFilesCount = 0;
  let hadStorageError = false;
  for (let i = 0; i < pathsToDelete.length; i += 100){
    const batch = pathsToDelete.slice(i, i + 100);
    const { data: removed, error: remErr } = await sb.storage.from("delivery-proofs").remove(batch);
    if (remErr) {
      hadStorageError = true;
    } else {
      deletedFilesCount += Array.isArray(removed) ? removed.length : batch.length;
    }
  }
  const clearedOrderIdSet = new Set();
  if (expiredPickupOrderIds.length) {
    await sb.from("delivery_orders").update({
      pickup_proof_photo_path: null,
      pickup_proof_purged_at: nowIso
    }).in("id", expiredPickupOrderIds);
    expiredPickupOrderIds.forEach((id)=>clearedOrderIdSet.add(id));
  }
  if (expiredDeliveryOrderIds.length) {
    await sb.from("delivery_orders").update({
      delivery_proof_photo_path: null,
      delivery_proof_purged_at: nowIso
    }).in("id", expiredDeliveryOrderIds);
    expiredDeliveryOrderIds.forEach((id)=>clearedOrderIdSet.add(id));
  }
  const clearedOrdersCount = clearedOrderIdSet.size;
  const runStatus = hadStorageError ? (deletedFilesCount > 0 ? "PARTIAL" : "FAILED") : "SUCCESS";
  const detailsAr = deletedFilesCount > 0 || clearedOrdersCount > 0
    ? `تم حذف ${deletedFilesCount} صورة إثبات منتهية الصلاحية (أقدم من ${days} أيام) وتحديث ${clearedOrdersCount} طلب.`
    : `لا توجد صور إثبات أقدم من ${days} أيام للحذف.`;
  await sb.from("storage_cleanup_runs").insert({
    bucket_id: "delivery-proofs",
    retention_days: days,
    trigger_source: triggerSource === "admin_manual" ? "admin_manual" : "scheduled_cron",
    actor_email: actor?.email || null,
    deleted_files_count: deletedFilesCount,
    cleared_orders_count: clearedOrdersCount,
    freed_bytes: freedBytes,
    status: runStatus,
    details_ar: detailsAr,
    executed_at: nowIso
  });
  if (actor) {
    await logAudit(sb, actor, "صور الإثبات", `تنظيف صور الإثبات المنتهية (+${days} أيام)`, `${deletedFilesCount} ملف / ${clearedOrdersCount} طلب`, detailsAr);
  }
  const { data: stats } = await sb.rpc("admin_delivery_proof_storage_stats", {
    p_retention_days: days
  });
  return {
    ok: true,
    retentionDays: days,
    deletedFilesCount,
    clearedOrdersCount,
    freedBytes,
    status: runStatus,
    detailsAr,
    executedAt: nowIso,
    stats: stats || null
  };
}
async function logAudit(sb, me, scope, action, target, note = "") {
  try {
    await sb.from("admin_audit_logs").insert({
      actor_email: me.email,
      actor_name: me.name,
      scope,
      action,
      target,
      note
    });
  } catch (_) {}
}
// حظر أو فك حظر المستخدم وسحب جلساته النشطة وإيقاف حساباته المتصلة فوراً
async function revokeAndBanAuthUser(sb, userId, ban, reasonAr = "") {
  if (!userId) return { ok: false, error: "MISSING_USER_ID" };
  const nowIso = new Date().toISOString();
  const { error: authErr } = await sb.auth.admin.updateUserById(userId, {
    ban_duration: ban ? "87600h" : "none"
  });
  if (authErr) {
    return { ok: false, error: authErr.message };
  }
  if (ban) {
    // سحب جميع رموز التجديد والجلسات النشطة فوراً لو دالة الحظر السريع موجودة بقاعدة البيانات
    try {
      await sb.rpc("rpc_admin_revoke_user_sessions", { p_user_id: userId });
    } catch (_) {}
  }
  try {
    const profPatch = {
      is_banned: ban,
      ban_reason_ar: ban ? (reasonAr || "تم حظر الحساب وإيقافه من قِبل الإدارة.") : null,
      banned_at: ban ? nowIso : null,
      force_logout_after: ban ? nowIso : null
    };
    const { error: profErr } = await sb.from("profiles").update(profPatch).eq("id", userId);
    if (profErr) {
      await sb.from("profiles").update({ updated_at: nowIso }).eq("id", userId);
    }
  } catch (_) {}
  if (ban) {
    await sb.from("restaurants").update({
      verification_status: "SUSPENDED",
      is_active: false,
      allow_resubmission: false
    }).eq("owner_user_id", userId);
    await sb.from("drivers").update({
      account_status: "suspended",
      availability_status: "offline"
    }).eq("id", userId);
  }
  return { ok: true };
}

// حذف طلب بالكامل مع تنظيف صوره وجميع الجداول المرتبطة به
async function purgeOrderSafe(sb, orderId) {
  if (!orderId) return { ok: false, error: "MISSING_ORDER_ID" };
  const { data: ord } = await sb.from("delivery_orders").select("receipt_storage_path, pickup_proof_photo_path, delivery_proof_photo_path, order_reference_number").eq("id", orderId).maybeSingle();
  if (ord?.receipt_storage_path) {
    await sb.storage.from("order-receipts").remove([ord.receipt_storage_path]);
  }
  const proofPaths = [ord?.pickup_proof_photo_path, ord?.delivery_proof_photo_path].filter(Boolean);
  if (proofPaths.length) {
    await sb.storage.from("delivery-proofs").remove(proofPaths);
  }
  const { error: rpcErr } = await sb.rpc("rpc_admin_purge_order", { p_order_id: orderId });
  if (!rpcErr) {
    return { ok: true, ord };
  }
  // المسار الاحتياطي لو دالة الحذف الذري لم تُطبق في قاعدة البيانات بعد
  await sb.from("restaurant_courier_fee_ledger").delete().eq("order_id", orderId);
  await sb.from("settlement_items").delete().eq("order_id", orderId);
  await sb.from("driver_settlement_items").delete().eq("order_id", orderId);
  await sb.from("restaurant_financial_ledger").delete().eq("order_id", orderId);
  await sb.from("driver_financial_ledger").delete().eq("order_id", orderId);
  await sb.from("order_return_requests").delete().eq("order_id", orderId);
  await sb.from("delivery_order_items").delete().eq("order_id", orderId);
  await sb.from("order_receipts").delete().eq("order_id", orderId);
  await sb.from("order_protected_contacts").delete().eq("order_id", orderId);
  await sb.from("delivery_verification_codes").delete().eq("order_id", orderId);
  await sb.from("driver_order_events").delete().eq("order_id", orderId);
  await sb.from("order_status_history").delete().eq("order_id", orderId);
  await sb.from("delivery_locations").delete().eq("order_id", orderId);
  await sb.from("restaurant_notifications").delete().eq("order_id", orderId);
  const { error: delErr } = await sb.from("delivery_orders").delete().eq("id", orderId);
  if (delErr) return { ok: false, error: delErr.message };
  return { ok: true, ord };
}

async function buildBootstrapPayload(sb, me) {
  const [driversRes, driverDocsRes, driverReqsRes, driverLocsRes, restaurantsRes, branchesRes, restDocsRes, restReqsRes, restNotesRes, ordersRes, orderItemsRes, orderReceiptsRes, orderHistoryRes, orderContactsRes, ledgerRes, restSettleRes, drvSettleRes, notifsRes, zonesRes, citiesRes, controlsRes, settingsRes, webAppsRes, ticketsRes, messagesRes, typingRes, profilesRes, adminsRes, auditRes, authUsersRes, driverChangeReqsRes, returnReqsRes, driverEventsRes, proofStatsRes, cleanupRunsRes, courierFeeRes] = await Promise.all([
    sb.from("drivers").select("*").order("created_at", {
      ascending: false
    }).limit(500),
    sb.from("driver_documents").select("*").order("created_at", {
      ascending: false
    }).limit(2000),
    sb.from("driver_registration_requests").select("*").order("submission_number", {
      ascending: false
    }).limit(500),
    sb.from("driver_locations").select("*").limit(500),
    sb.from("restaurants").select("*").order("created_at", {
      ascending: false
    }).limit(500),
    sb.from("restaurant_branches").select("*").order("created_at", {
      ascending: false
    }).limit(1000),
    sb.from("restaurant_documents").select("*").order("uploaded_at", {
      ascending: false
    }).limit(2000),
    sb.from("registration_requests").select("*").order("created_at", {
      ascending: false
    }).limit(500),
    sb.from("registration_admin_internal_notes").select("*").order("created_at", {
      ascending: false
    }).limit(500),
    sb.from("delivery_orders").select("*").order("created_at", {
      ascending: false
    }).limit(300),
    sb.from("delivery_order_items").select("*").limit(1000),
    sb.from("order_receipts").select("*").order("created_at", {
      ascending: false
    }).limit(300),
    sb.from("order_status_history").select("*").order("created_at", {
      ascending: true
    }).limit(1000),
    sb.from("order_protected_contacts").select("*").limit(300),
    sb.from("restaurant_financial_ledger").select("*").order("created_at", {
      ascending: false
    }).limit(300),
    sb.from("weekly_settlements").select("*").order("created_at", {
      ascending: false
    }).limit(200),
    sb.from("driver_weekly_settlements").select("*").order("created_at", {
      ascending: false
    }).limit(200),
    sb.from("restaurant_notifications").select("*").order("created_at", {
      ascending: false
    }).limit(80),
    sb.from("operating_zones").select("*").order("created_at", {
      ascending: false
    }).limit(200),
    sb.from("operating_cities").select("*").order("sort_order", {
      ascending: true
    }).limit(200),
    sb.from("app_controls").select("*").eq("id", 1).maybeSingle(),
    sb.from("platform_settings").select("*").eq("id", 1).maybeSingle(),
    sb.from("web_applications").select("*").order("created_at", {
      ascending: false
    }).limit(300),
    sb.from("support_tickets").select("*").order("updated_at", {
      ascending: false
    }).limit(200),
    sb.from("support_messages").select("*").order("created_at", {
      ascending: true
    }).limit(1500),
    sb.from("support_typing_states").select("*").limit(300),
    sb.from("profiles").select("*").order("created_at", {
      ascending: false
    }).limit(500),
    me.isOwner ? sb.from("platform_admins").select("*").order("created_at", {
      ascending: false
    }) : Promise.resolve({
      data: []
    }),
    sb.from("admin_audit_logs").select("*").order("created_at", {
      ascending: false
    }).limit(120),
    me.isOwner ? sb.auth.admin.listUsers({
      perPage: 1000
    }) : Promise.resolve({
      data: {
        users: []
      }
    }),
    sb.from("driver_change_requests").select("*").order("created_at", {
      ascending: false
    }).limit(250),
    sb.from("order_return_requests").select("*").order("created_at", {
      ascending: false
    }).limit(250),
    sb.from("driver_order_events").select("*").order("created_at", {
      ascending: false
    }).limit(400),
    sb.rpc("admin_delivery_proof_storage_stats", {
      p_retention_days: 3
    }),
    sb.from("storage_cleanup_runs").select("*").eq("bucket_id", "delivery-proofs").order("executed_at", {
      ascending: false
    }).limit(15),
    sb.from("restaurant_courier_fee_ledger").select("*").order("recognized_at", {
      ascending: false
    }).limit(600)
  ]);
  const drivers = driversRes.data || [];
  const driverDocs = driverDocsRes.data || [];
  const driverReqs = driverReqsRes.data || [];
  const driverLocs = driverLocsRes.data || [];
  const restaurants = restaurantsRes.data || [];
  const branches = branchesRes.data || [];
  const restDocs = restDocsRes.data || [];
  const restReqs = restReqsRes.data || [];
  const restNotes = restNotesRes.data || [];
  const orders = ordersRes.data || [];
  const orderItems = orderItemsRes.data || [];
  const orderReceipts = orderReceiptsRes.data || [];
  const orderHistory = orderHistoryRes.data || [];
  const orderContacts = orderContactsRes.data || [];
  const ledger = ledgerRes.data || [];
  const restSettles = restSettleRes.data || [];
  const drvSettles = drvSettleRes.data || [];
  const notifs = notifsRes.data || [];
  const zones = zonesRes.data || [];
  const cities = citiesRes.data || [];
  const webApps = webAppsRes.data || [];
  const tickets = ticketsRes.data || [];
  const messages = messagesRes.data || [];
  const typingRows = typingRes.data || [];
  const profiles = profilesRes.data || [];
  const rawAuthUsers = authUsersRes?.data?.users || [];
  const webDocPaths = [];
  for (const app of webApps){
    const docsObj = app.documents && typeof app.documents === "object" ? app.documents : {};
    for (const val of Object.values(docsObj)){
      if (typeof val === "string" && val) webDocPaths.push(val);
      else if (val && typeof val === "object" && typeof val.path === "string") {
        webDocPaths.push(val.path);
      }
    }
  }
  const driverChangeReqs = driverChangeReqsRes?.data || [];
  const returnReqs = returnReqsRes?.data || [];
  const driverEvents = driverEventsRes?.data || [];
  const allDriverDocPaths = [
    ...driverDocs.map((d)=>d.storage_path),
    ...drivers.map((d)=>d.profile_image),
    ...driverChangeReqs.map((c)=>c.proposed_storage_path),
    ...driverChangeReqs.map((c)=>c.current_storage_path)
  ];
  const allStorefrontPaths = [
    ...restDocs.filter((d)=>d.document_type === "STOREFRONT_PHOTO").map((d)=>d.secure_storage_path),
    ...restaurants.map((r)=>r.logo_storage_path)
  ];
  const allDeliveryProofPaths = [
    ...orders.map((o)=>o.pickup_proof_photo_path),
    ...orders.map((o)=>o.delivery_proof_photo_path)
  ];
  const allSupportAudioPaths = messages.filter((m)=>m.audio_storage_path).map((m)=>m.audio_storage_path);
  const allSupportImagePaths = messages.filter((m)=>m.image_storage_path).map((m)=>m.image_storage_path);
  const [driverDocUrls, driverAvatarUrls, restDocUrls, restStorefrontUrls, receiptUrls, webDocUrls, deliveryProofUrls, supportAudioUrls, supportImageUrls] = await Promise.all([
    batchSignUrls(sb, "driver-documents", allDriverDocPaths),
    batchSignUrls(sb, "driver-avatars", [
      ...drivers.map((d)=>d.profile_image),
      ...driverChangeReqs.map((c)=>c.proposed_storage_path),
      ...driverChangeReqs.map((c)=>c.current_storage_path)
    ]),
    batchSignUrls(sb, "restaurant-documents", restDocs.filter((d)=>d.document_type !== "STOREFRONT_PHOTO").map((d)=>d.secure_storage_path)),
    batchSignUrls(sb, "restaurant-storefronts", allStorefrontPaths),
    batchSignUrls(sb, "order-receipts", [
      ...orders.map((o)=>o.receipt_storage_path),
      ...orderReceipts.map((r)=>r.storage_path)
    ]),
    batchSignUrls(sb, "web-application-docs", webDocPaths),
    batchSignUrls(sb, "delivery-proofs", allDeliveryProofPaths),
    batchSignUrls(sb, "support-audio", allSupportAudioPaths),
    batchSignUrls(sb, "support-images", allSupportImagePaths)
  ]);
  const missingStorefront = restDocs.filter((d)=>d.document_type === "STOREFRONT_PHOTO" && !restStorefrontUrls.has(d.secure_storage_path)).map((d)=>d.secure_storage_path);
  if (missingStorefront.length) {
    const extra = await batchSignUrls(sb, "restaurant-documents", missingStorefront);
    extra.forEach((v, k)=>restStorefrontUrls.set(k, v));
  }
  const locByDriver = new Map(driverLocs.map((l)=>[
      l.driver_id,
      l
    ]));
  const docsByDriver = new Map();
  for (const d of driverDocs){
    const arr = docsByDriver.get(d.driver_id) || [];
    arr.push({
      ...d,
      signed_url: driverDocUrls.get(d.storage_path) || ""
    });
    docsByDriver.set(d.driver_id, arr);
  }
  const reqByDriver = new Map();
  for (const r of driverReqs){
    if (!reqByDriver.has(r.driver_id)) reqByDriver.set(r.driver_id, r);
  }
  const ACTIVE_ORDER_STATUSES = new Set([
    "ACCEPTED",
    "DRIVER_ACCEPTED",
    "DRIVER_HEADING_TO_RESTAURANT",
    "DRIVER_ARRIVED_AT_RESTAURANT",
    "DRIVER_ARRIVED_RESTAURANT",
    "PICKED_UP",
    "DRIVER_HEADING_TO_CUSTOMER",
    "HEADING_TO_CUSTOMER",
    "RETURNING_TO_RESTAURANT"
  ]);
  const pendingChangeCountByDriver = new Map();
  for (const cr of driverChangeReqs){
    if (cr.status === "PENDING_REVIEW") {
      pendingChangeCountByDriver.set(cr.driver_id, (pendingChangeCountByDriver.get(cr.driver_id) || 0) + 1);
    }
  }
  const profileMap = new Map(profiles.map((p)=>[
      p.id,
      p
    ]));
  const authUserById = new Map(rawAuthUsers.map((u)=>[
      String(u.id || ""),
      u
    ]));
  const resolveDriverImgUrl = (path)=>{
    if (!path) return "";
    if (String(path).startsWith("https://")) return String(path);
    return driverDocUrls.get(path) || driverAvatarUrls.get(path) || "";
  };
  const enrichedDrivers = drivers.map((d)=>{
    const dDocs = docsByDriver.get(d.id) || [];
    const personalDoc = dDocs.find((x)=>x.document_type === "personal_photo" && x.signed_url);
    const personalDocUrl = personalDoc?.signed_url || "";
    const profileStr = String(d.profile_image || "");
    const isGoogleProfile = profileStr.includes("googleusercontent.com");
    const resolvedProfileUrl = resolveDriverImgUrl(d.profile_image);
    const preferredAvatar = (!isGoogleProfile && resolvedProfileUrl) || personalDocUrl || resolvedProfileUrl || "";
    const prof = profileMap.get(d.id);
    const aUser = authUserById.get(d.id);
    return {
      ...d,
      email: d.email || prof?.email || aUser?.email || "",
      is_banned: Boolean(prof?.is_banned) || Boolean(aUser?.banned_until && Date.parse(aUser.banned_until) > Date.now()),
      ban_reason_ar: prof?.ban_reason_ar || "",
      banned_until: aUser?.banned_until || null,
      avatar_url: preferredAvatar,
      personal_photo_url: personalDocUrl || (!isGoogleProfile ? resolvedProfileUrl : "") || resolvedProfileUrl || "",
      google_avatar_url: isGoogleProfile ? profileStr : "",
      location: locByDriver.get(d.id) || null,
      documents: dDocs,
      latest_request: reqByDriver.get(d.id) || null,
      pending_change_requests_count: pendingChangeCountByDriver.get(d.id) || 0,
      active_orders: [],
      active_orders_count: 0,
      radar_locked_by_limit: false
    };
  });
  const branchesByRest = new Map();
  const branchById = new Map();
  for (const b of branches){
    branchById.set(b.id, b);
    const arr = branchesByRest.get(b.restaurant_id) || [];
    arr.push(b);
    branchesByRest.set(b.restaurant_id, arr);
  }
  const docsByRest = new Map();
  for (const d of restDocs){
    const arr = docsByRest.get(d.restaurant_id) || [];
    const signed = d.document_type === "STOREFRONT_PHOTO" ? restStorefrontUrls.get(d.secure_storage_path) || restDocUrls.get(d.secure_storage_path) || "" : restDocUrls.get(d.secure_storage_path) || restStorefrontUrls.get(d.secure_storage_path) || "";
    arr.push({
      ...d,
      signed_url: signed
    });
    docsByRest.set(d.restaurant_id, arr);
  }
  const reqByRest = new Map();
  for (const r of restReqs){
    if (!reqByRest.has(r.restaurant_id)) reqByRest.set(r.restaurant_id, r);
  }
  const notesByReq = new Map();
  for (const n of restNotes){
    const arr = notesByReq.get(n.registration_request_id) || [];
    arr.push(n);
    notesByReq.set(n.registration_request_id, arr);
  }
  const restLogoMap = new Map();
  const restStorefrontMap = new Map();
  const restPhoneMap = new Map();
  const enrichedRestaurants = restaurants.map((r)=>{
    const lr = reqByRest.get(r.id) || null;
    const rDocs = docsByRest.get(r.id) || [];
    const sfDoc = rDocs.find((d)=>d.document_type === "STOREFRONT_PHOTO" && d.signed_url);
    const storefrontUrl = sfDoc?.signed_url || (r.logo_storage_path ? restStorefrontUrls.get(r.logo_storage_path) || restDocUrls.get(r.logo_storage_path) || "" : "");
    const logoUrl = (r.logo_url && String(r.logo_url).startsWith("https://") ? r.logo_url : "") || (r.logo_storage_path ? restStorefrontUrls.get(r.logo_storage_path) || restDocUrls.get(r.logo_storage_path) || "" : "") || storefrontUrl || "";
    if (logoUrl) restLogoMap.set(r.id, logoUrl);
    if (storefrontUrl) restStorefrontMap.set(r.id, storefrontUrl);
    if (r.contact_phone) restPhoneMap.set(r.id, String(r.contact_phone));
    const ownerProf = r.owner_user_id ? profileMap.get(r.owner_user_id) : null;
    const ownerAuth = r.owner_user_id ? authUserById.get(r.owner_user_id) : null;
    const ownerIsBanned = Boolean(ownerProf?.is_banned) || Boolean(ownerAuth?.banned_until && Date.parse(ownerAuth.banned_until) > Date.now());
    return {
      ...r,
      owner_email: ownerProf?.email || ownerAuth?.email || "",
      owner_is_banned: ownerIsBanned,
      is_banned: ownerIsBanned,
      ban_reason_ar: ownerProf?.ban_reason_ar || "",
      banned_until: ownerAuth?.banned_until || null,
      logo_signed_url: logoUrl,
      storefront_signed_url: storefrontUrl,
      branches: branchesByRest.get(r.id) || [],
      documents: rDocs,
      latest_request: lr,
      internal_notes: lr?.id ? notesByReq.get(String(lr.id)) || [] : []
    };
  });
  const itemsByOrder = new Map();
  for (const it of orderItems){
    const arr = itemsByOrder.get(it.order_id) || [];
    arr.push(it);
    itemsByOrder.set(it.order_id, arr);
  }
  const histByOrder = new Map();
  for (const h of orderHistory){
    const arr = histByOrder.get(h.order_id) || [];
    arr.push(h);
    histByOrder.set(h.order_id, arr);
  }
  const contactByOrder = new Map(orderContacts.map((c)=>[
      c.order_id,
      c.customer_phone
    ]));
  const receiptByOrder = new Map(orderReceipts.map((r)=>[
      r.order_id,
      r
    ]));
  const restNameMap = new Map(restaurants.map((r)=>[
      r.id,
      r.name_ar
    ]));
  const driverNameMap = new Map(drivers.map((d)=>[
      d.id,
      d.full_name
    ]));
  const driverPhoneMap = new Map(drivers.map((d)=>[
      d.id,
      d.phone || ""
    ]));
  const driverAvatarMap = new Map(enrichedDrivers.map((d)=>[
      d.id,
      d.avatar_url || ""
    ]));
  const orderMap = new Map(orders.map((o)=>[
      o.id,
      o
    ]));
  const returnByOrder = new Map();
  for (const rr of returnReqs){
    if (!returnByOrder.has(rr.order_id)) returnByOrder.set(rr.order_id, rr);
  }
  const eventsByOrder = new Map();
  for (const ev of driverEvents){
    const arr = eventsByOrder.get(ev.order_id) || [];
    arr.push(ev);
    eventsByOrder.set(ev.order_id, arr);
  }
  const RETENTION_MS = 3 * 86400 * 1000;
  const enrichedOrders = orders.map((o)=>{
    const rec = receiptByOrder.get(o.id) || null;
    const rr = returnByOrder.get(o.id) || null;
    const rBranches = branchesByRest.get(o.restaurant_id) || [];
    const primaryBr = (o.branch_id ? branchById.get(o.branch_id) : null) || rBranches.find((b)=>b.is_primary) || rBranches[0] || null;
    const pickupLat = o.pickup_latitude ?? primaryBr?.pickup_latitude ?? null;
    const pickupLng = o.pickup_longitude ?? primaryBr?.pickup_longitude ?? null;
    const pickupUpAt = o.pickup_proof_photo_path ? (o.pickup_proof_uploaded_at || o.picked_up_at || o.updated_at || o.created_at || null) : (o.pickup_proof_uploaded_at || null);
    const deliveryUpAt = o.delivery_proof_photo_path ? (o.delivery_proof_uploaded_at || o.delivered_at || o.updated_at || o.created_at || null) : (o.delivery_proof_uploaded_at || null);
    const pickupExpAt = o.pickup_proof_photo_path && pickupUpAt ? new Date(new Date(pickupUpAt).getTime() + RETENTION_MS).toISOString() : null;
    const deliveryExpAt = o.delivery_proof_photo_path && deliveryUpAt ? new Date(new Date(deliveryUpAt).getTime() + RETENTION_MS).toISOString() : null;
    return {
      ...o,
      pickup_latitude: pickupLat,
      pickup_longitude: pickupLng,
      branch_name: primaryBr?.name_ar || "",
      restaurant_name: restNameMap.get(o.restaurant_id) || "مطعم",
      restaurant_logo_url: restLogoMap.get(o.restaurant_id) || "",
      restaurant_storefront_url: restStorefrontMap.get(o.restaurant_id) || "",
      driver_name: o.assigned_driver_id ? driverNameMap.get(o.assigned_driver_id) || "" : "",
      driver_phone: o.assigned_driver_id ? driverPhoneMap.get(o.assigned_driver_id) || "" : "",
      driver_avatar_url: o.assigned_driver_id ? driverAvatarMap.get(o.assigned_driver_id) || "" : "",
      customer_phone: contactByOrder.get(o.id) || "",
      receipt: rec ? {
        ...rec,
        signed_url: receiptUrls.get(rec.storage_path) || ""
      } : null,
      receipt_url: receiptUrls.get(o.receipt_storage_path) || (rec ? receiptUrls.get(rec.storage_path) || "" : ""),
      pickup_proof_url: o.pickup_proof_photo_path ? deliveryProofUrls.get(o.pickup_proof_photo_path) || "" : "",
      delivery_proof_url: o.delivery_proof_photo_path ? deliveryProofUrls.get(o.delivery_proof_photo_path) || "" : "",
      pickup_proof_uploaded_at: pickupUpAt,
      delivery_proof_uploaded_at: deliveryUpAt,
      pickup_proof_expires_at: pickupExpAt,
      delivery_proof_expires_at: deliveryExpAt,
      pickup_proof_purged_at: o.pickup_proof_purged_at || null,
      delivery_proof_purged_at: o.delivery_proof_purged_at || null,
      return_request: rr || null,
      driver_events: eventsByOrder.get(o.id) || [],
      items: itemsByOrder.get(o.id) || [],
      history: histByOrder.get(o.id) || []
    };
  });
  const activeOrdersByDriver = new Map();
  for (const eo of enrichedOrders){
    if (eo.assigned_driver_id && ACTIVE_ORDER_STATUSES.has(eo.status)) {
      const arr = activeOrdersByDriver.get(eo.assigned_driver_id) || [];
      arr.push({
        id: eo.id,
        order_number: eo.order_number,
        order_reference_number: eo.order_reference_number,
        order_suffix_3: eo.order_suffix_3,
        restaurant_name: eo.restaurant_name,
        restaurant_logo_url: eo.restaurant_logo_url,
        restaurant_storefront_url: eo.restaurant_storefront_url,
        customer_name: eo.customer_name,
        detailed_address_ar: eo.detailed_address_ar,
        pickup_latitude: eo.pickup_latitude,
        pickup_longitude: eo.pickup_longitude,
        customer_latitude: eo.customer_latitude,
        customer_longitude: eo.customer_longitude,
        status: eo.status,
        delivery_fee: eo.delivery_fee,
        driver_net_earning: eo.driver_net_earning,
        accepted_at: eo.accepted_at,
        assigned_by_admin_email: eo.assigned_by_admin_email || null,
        admin_assignment_note: eo.admin_assignment_note || null
      });
      activeOrdersByDriver.set(eo.assigned_driver_id, arr);
    }
  }
  for (const ed of enrichedDrivers){
    const act = activeOrdersByDriver.get(ed.id) || [];
    ed.active_orders = act;
    ed.active_orders_count = act.length;
    ed.radar_locked_by_limit = act.length >= 2;
  }
  const driverMapFull = new Map(enrichedDrivers.map((d)=>[
      d.id,
      d
    ]));
  const enrichedChangeRequests = driverChangeReqs.map((cr)=>{
    const drv = driverMapFull.get(cr.driver_id);
    const existingDoc = (drv?.documents || []).find((doc)=>doc.document_type === (cr.change_type === "profile_photo" ? "personal_photo" : cr.change_type));
    return {
      ...cr,
      driver_name: drv?.full_name || "مندوب",
      driver_code: drv?.driver_code || "",
      driver_phone: drv?.phone || "",
      driver_avatar_url: drv?.avatar_url || "",
      current_photo_url: resolveDriverImgUrl(cr.current_storage_path) || existingDoc?.signed_url || (cr.change_type === "profile_photo" || cr.change_type === "personal_photo" ? drv?.avatar_url || "" : ""),
      proposed_photo_url: resolveDriverImgUrl(cr.proposed_storage_path)
    };
  });
  const enrichedReturnRequests = returnReqs.map((rr)=>{
    const ord = orderMap.get(rr.order_id);
    return {
      ...rr,
      order_number: ord?.order_number || "",
      order_reference_number: ord?.order_reference_number || "",
      restaurant_name: restNameMap.get(rr.restaurant_id) || "مطعم",
      driver_name: driverNameMap.get(rr.driver_id) || "مندوب"
    };
  });
  const enrichedReceipts = orderReceipts.map((rec)=>{
    const ord = orderMap.get(rec.order_id);
    return {
      ...rec,
      signed_url: receiptUrls.get(rec.storage_path) || "",
      order_reference_number: ord?.order_reference_number || ord?.order_number || "",
      restaurant_name: ord ? restNameMap.get(ord.restaurant_id) || "مطعم" : "مطعم",
      customer_name: ord?.customer_name || ""
    };
  });
  const enrichedLedger = ledger.map((l)=>{
    const ord = orderMap.get(l.order_id);
    return {
      ...l,
      restaurant_name: restNameMap.get(l.restaurant_id) || "مطعم",
      order_reference_number: ord?.order_reference_number || ord?.order_number || ""
    };
  });
  // حساب عمولة المندوب الثابتة (٥ جنيه افتراضياً لكل أوردر اتوصل أو رجع للمطعم — الأوردرات الملغاة لا تُحتسب)
  const courierFeeUnit = Number(settingsRes.data?.restaurant_courier_fee_egp ?? 5) >= 0 ? Number(settingsRes.data?.restaurant_courier_fee_egp ?? 5) : 5;
  const courierFeeTableReady = !courierFeeRes?.error;
  const rawCourierFees = (Array.isArray(courierFeeRes?.data) ? courierFeeRes.data : [])
    .filter((cf)=>String(cf.event_reason || "") !== "CANCELLED" && String(cf.order_final_status || "") !== "CANCELLED");
  const enrichedCourierFeeLedger = courierFeeTableReady
    ? rawCourierFees.map((cf)=>{
        const ord = orderMap.get(cf.order_id);
        return {
          ...cf,
          restaurant_name: restNameMap.get(cf.restaurant_id) || "مطعم",
          driver_name: cf.driver_id ? driverNameMap.get(cf.driver_id) || "مندوب" : "",
          order_reference_number: cf.order_reference_number || ord?.order_reference_number || ord?.order_number || "",
          order_number: cf.order_number ?? ord?.order_number ?? null
        };
      })
    : orders
        .filter((o)=>["DELIVERED", "COMPLETED", "RETURNED_TO_RESTAURANT"].includes(String(o.status || "")))
        .map((o)=>({
          id: `preview-${o.id}`,
          order_id: o.id,
          restaurant_id: o.restaurant_id,
          driver_id: o.assigned_driver_id || o.cancelled_by_driver_id || null,
          restaurant_name: restNameMap.get(o.restaurant_id) || "مطعم",
          driver_name: (o.assigned_driver_id || o.cancelled_by_driver_id) ? driverNameMap.get(o.assigned_driver_id || o.cancelled_by_driver_id) || "مندوب" : "",
          order_number: o.order_number || null,
          order_reference_number: o.order_reference_number || o.order_number || "",
          order_final_status: o.status,
          event_reason: o.status === "RETURNED_TO_RESTAURANT" ? "RETURNED" : "DELIVERED",
          had_driver_assigned: Boolean(o.assigned_driver_id || o.cancelled_by_driver_id),
          fee_amount_egp: courierFeeUnit,
          fee_status: "DUE",
          recognized_at: o.delivered_at || o.returned_to_restaurant_at || o.updated_at || o.created_at,
          settled_at: null,
          virtual_preview: true
        }));
  const courierSummaryMap = new Map();
  for (const r of restaurants){
    courierSummaryMap.set(r.id, {
      restaurant_id: r.id,
      restaurant_name: r.name_ar || "مطعم",
      total_orders: 0,
      delivered_count: 0,
      returned_count: 0,
      cancelled_count: 0,
      total_fee_egp: 0,
      due_fee_egp: 0,
      settled_fee_egp: 0,
      waived_fee_egp: 0,
      last_recognized_at: null
    });
  }
  for (const row of enrichedCourierFeeLedger){
    const rid = row.restaurant_id;
    if (!rid) continue;
    if (!courierSummaryMap.has(rid)) {
      courierSummaryMap.set(rid, {
        restaurant_id: rid,
        restaurant_name: row.restaurant_name || "مطعم",
        total_orders: 0,
        delivered_count: 0,
        returned_count: 0,
        cancelled_count: 0,
        total_fee_egp: 0,
        due_fee_egp: 0,
        settled_fee_egp: 0,
        waived_fee_egp: 0,
        last_recognized_at: null
      });
    }
    const bucket = courierSummaryMap.get(rid);
    const amt = Number(row.fee_amount_egp || 0);
    const st = String(row.fee_status || "DUE");
    if (st !== "WAIVED") {
      bucket.total_orders += 1;
      bucket.total_fee_egp += amt;
      if (row.event_reason === "CANCELLED") bucket.cancelled_count += 1;
      else if (row.event_reason === "RETURNED") bucket.returned_count += 1;
      else bucket.delivered_count += 1;
    } else {
      bucket.waived_fee_egp += amt;
    }
    if (st === "DUE") bucket.due_fee_egp += amt;
    else if (st === "SETTLED") bucket.settled_fee_egp += amt;
    if (row.recognized_at && (!bucket.last_recognized_at || Date.parse(row.recognized_at) > Date.parse(bucket.last_recognized_at))) {
      bucket.last_recognized_at = row.recognized_at;
    }
  }
  const courierFeeSummary = Array.from(courierSummaryMap.values()).filter((x)=>x.total_orders > 0 || x.waived_fee_egp > 0).sort((a, b)=>b.due_fee_egp - a.due_fee_egp || b.total_orders - a.total_orders);
  const enrichedRestSettles = restSettles.map((s)=>({
      ...s,
      restaurant_name: restNameMap.get(s.restaurant_id) || "مطعم"
    }));
  const enrichedDrvSettles = drvSettles.map((s)=>({
      ...s,
      driver_name: driverNameMap.get(s.driver_id) || "مندوب"
    }));
  const enrichedNotifs = notifs.map((n)=>({
      ...n,
      restaurant_name: restNameMap.get(n.restaurant_id) || "مطعم"
    }));
  const enrichedWebApps = webApps.map((app)=>{
    const docsObj = app.documents && typeof app.documents === "object" ? app.documents : {};
    const signedDocs = {};
    for (const [k, v] of Object.entries(docsObj)){
      const path = typeof v === "string" ? v : v?.path || "";
      if (path) signedDocs[k] = {
        path,
        signed_url: webDocUrls.get(path) || ""
      };
    }
    return {
      ...app,
      signed_documents: signedDocs
    };
  });
  const TYPING_STALE_MS = 12000;
  const nowMs = Date.now();
  const typingByTicket = new Map();
  for (const row of typingRows){
    const active = Boolean(row.is_typing) && row.updated_at && (nowMs - Date.parse(row.updated_at) < TYPING_STALE_MS);
    const cur = typingByTicket.get(row.ticket_id) || { driver: false, restaurant: false, support: false };
    if (row.actor_role === "driver") cur.driver = active;
    else if (row.actor_role === "restaurant") cur.restaurant = active;
    else cur.support = active;
    typingByTicket.set(row.ticket_id, cur);
  }
  const msgsByTicket = new Map();
  for (const m of messages){
    const arr = msgsByTicket.get(m.ticket_id) || [];
    arr.push({
      ...m,
      message_type: m.message_type || (m.image_storage_path ? "image" : (m.audio_storage_path ? "audio" : "text")),
      image_signed_url: m.image_storage_path ? supportImageUrls.get(m.image_storage_path) || "" : "",
      audio_signed_url: m.audio_storage_path ? supportAudioUrls.get(m.audio_storage_path) || "" : ""
    });
    msgsByTicket.set(m.ticket_id, arr);
  }
  const enrichedTickets = tickets.map((t)=>{
      const isRest = t.participant_type === "restaurant" || (!!t.restaurant_id && !t.driver_id);
      const restName = t.restaurant_id ? (restNameMap.get(t.restaurant_id) || "مطعم") : "";
      const drvName = t.driver_id ? (driverNameMap.get(t.driver_id) || "مندوب") : "";
      const tMsgs = msgsByTicket.get(t.id) || [];
      const typ = typingByTicket.get(t.id) || { driver: false, restaurant: false, support: false };
      const drvAvatar = t.driver_id ? (driverAvatarMap.get(t.driver_id) || "") : "";
      const restLogo = t.restaurant_id ? (restLogoMap.get(t.restaurant_id) || "") : "";
      const restStorefront = t.restaurant_id ? (restStorefrontMap.get(t.restaurant_id) || "") : "";
      const phone = isRest ? (t.restaurant_id ? (restPhoneMap.get(t.restaurant_id) || "") : "") : (t.driver_id ? (driverPhoneMap.get(t.driver_id) || "") : "");
      const unreadCount = tMsgs.filter((m)=>m.sender_role !== "support" && !m.is_read).length;
      return {
        ...t,
        participant_type: isRest ? "restaurant" : "driver",
        restaurant_name: restName,
        restaurant_logo_url: restLogo,
        restaurant_storefront_url: restStorefront,
        driver_name: drvName,
        driver_avatar_url: drvAvatar,
        participant_name: isRest ? restName : drvName,
        participant_avatar_url: isRest ? (restLogo || restStorefront) : drvAvatar,
        participant_phone: phone,
        driver_is_typing: typ.driver,
        restaurant_is_typing: typ.restaurant,
        admin_is_typing: typ.support,
        unread_count: unreadCount,
        messages: tMsgs
      };
    });
  const enrichedAuthUsers = rawAuthUsers.map((u)=>{
    const id = String(u.id || "");
    const prof = profileMap.get(id);
    return {
      id,
      email: u.email || prof?.email || "",
      full_name: prof?.full_name || "",
      phone: prof?.phone || u.phone || "",
      account_type: prof?.account_type || "DRIVER",
      email_confirmed_at: u.email_confirmed_at || null,
      banned_until: u.banned_until || null,
      is_banned: Boolean(prof?.is_banned) || Boolean(u.banned_until && Date.parse(u.banned_until) > Date.now()),
      ban_reason_ar: prof?.ban_reason_ar || "",
      banned_at: prof?.banned_at || null,
      created_at: u.created_at || prof?.created_at || null,
      last_sign_in_at: u.last_sign_in_at || null
    };
  });
  return {
    ok: true,
    me,
    serverTime: new Date().toISOString(),
    drivers: enrichedDrivers,
    restaurants: enrichedRestaurants,
    orders: enrichedOrders,
    orderReceipts: enrichedReceipts,
    restaurantLedger: enrichedLedger,
    courierFeeLedger: enrichedCourierFeeLedger,
    courierFeeSummary,
    courierFeeTableReady,
    restaurantSettlements: enrichedRestSettles,
    driverSettlements: enrichedDrvSettles,
    notifications: enrichedNotifs,
    zones,
    cities,
    webApplications: enrichedWebApps,
    supportTickets: enrichedTickets,
    authUsers: enrichedAuthUsers,
    appControls: controlsRes.data || null,
    platformSettings: settingsRes.data || null,
    driverChangeRequests: enrichedChangeRequests,
    returnRequests: enrichedReturnRequests,
    proofRetention: {
      retentionDays: 3,
      stats: proofStatsRes?.data || null,
      recentRuns: cleanupRunsRes?.data || []
    },
    admins: adminsRes.data || [],
    auditLogs: auditRes.data || []
  };
}
Deno.serve(async (req)=>{
  if (req.method === "OPTIONS") {
    return new Response("ok", {
      headers: CORS_HEADERS
    });
  }
  try {
    const sb = getAdminClient();
    const cleanupHeader = req.headers.get("x-sekka-cleanup-secret") || "";
    if (req.method === "POST" && cleanupHeader) {
      const expectedSecret = Deno.env.get("SEKKA_PROOF_CLEANUP_SECRET") || "";
      if (!expectedSecret || !timingSafeEqualStr(cleanupHeader, expectedSecret)) {
        return jsonResp({
          ok: false,
          error: "UNAUTHORIZED_SCHEDULED_JOB"
        }, 401);
      }
      const schedBody = await req.json().catch(()=>({}));
      if (schedBody.action === "proofs_cleanup_scheduled") {
        const result = await runDeliveryProofsCleanup(sb, schedBody.retentionDays || 3, "scheduled_cron", null);
        return jsonResp(result);
      }
      return jsonResp({
        ok: false,
        error: "UNKNOWN_SCHEDULED_ACTION"
      }, 400);
    }
    const auth = await verifyGoogleAdmin(req, sb);
    if (!auth.ok) {
      return jsonResp({
        ok: false,
        error: auth.error
      }, auth.status);
    }
    const body = req.method === "POST" ? await req.json().catch(()=>({})) : {};
    const action = String(body.action || (req.method === "GET" ? "bootstrap" : ""));
    const { me } = auth;
    if (action === "whoami") {
      return jsonResp({
        ok: true,
        me,
        sessionToken: auth.sessionToken || "",
        sessionExp: auth.sessionExp || 0
      });
    }
    if (!me.canAccessAdmin) {
      return jsonResp({
        ok: false,
        error: "FORBIDDEN_NOT_AUTHORIZED"
      }, 403);
    }
    if (action === "bootstrap") {
      const bootstrapPayload = await buildBootstrapPayload(sb, me);
      return jsonResp({
        ...bootstrapPayload,
        sessionToken: auth.sessionToken || "",
        sessionExp: auth.sessionExp || 0
      });
    }
    if (action === "fleet_live") {
      const ACTIVE_ORDER_STATUSES = new Set([
        "ACCEPTED",
        "DRIVER_ACCEPTED",
        "DRIVER_HEADING_TO_RESTAURANT",
        "DRIVER_ARRIVED_AT_RESTAURANT",
        "DRIVER_ARRIVED_RESTAURANT",
        "PICKED_UP",
        "DRIVER_HEADING_TO_CUSTOMER",
        "HEADING_TO_CUSTOMER",
        "RETURNING_TO_RESTAURANT"
      ]);
      const [driversRes, driverDocsRes, locsRes, ordersRes, branchesRes, restsRes, restDocsRes, zonesRes, citiesRes] = await Promise.all([
        sb.from("drivers").select("id, full_name, phone, driver_code, profile_image, vehicle_type, vehicle_model, vehicle_plate_number, account_status, availability_status, verification_status, updated_at"),
        sb.from("driver_documents").select("driver_id, document_type, storage_path").eq("document_type", "personal_photo"),
        sb.from("driver_locations").select("*"),
        sb.from("delivery_orders").select("id, order_number, order_reference_number, order_suffix_3, status, assigned_driver_id, restaurant_id, branch_id, customer_name, detailed_address_ar, pickup_latitude, pickup_longitude, customer_latitude, customer_longitude, delivery_fee, driver_net_earning, created_at").not("status", "in", '("DELIVERED","COMPLETED","CANCELLED")'),
        sb.from("restaurant_branches").select("id, restaurant_id, name_ar, address_ar, pickup_latitude, pickup_longitude, is_primary, is_active"),
        sb.from("restaurants").select("id, name_ar, logo_url, logo_storage_path, contact_phone"),
        sb.from("restaurant_documents").select("restaurant_id, document_type, secure_storage_path").eq("document_type", "STOREFRONT_PHOTO"),
        sb.from("operating_zones").select("*"),
        sb.from("operating_cities").select("*").order("sort_order", { ascending: true })
      ]);
      const fDrivers = driversRes.data || [];
      const fDrvDocs = driverDocsRes.data || [];
      const fRests = restsRes.data || [];
      const fRestDocs = restDocsRes.data || [];
      const fBranches = branchesRes.data || [];
      const fOrders = ordersRes.data || [];
      const drvDocPaths = [...fDrvDocs.map((d)=>d.storage_path), ...fDrivers.map((d)=>d.profile_image)].filter((p)=>p && !String(p).startsWith("https://"));
      const restSfPaths = [...fRestDocs.map((d)=>d.secure_storage_path), ...fRests.map((r)=>r.logo_storage_path)].filter(Boolean);
      const [drvDocUrlMap, drvAvUrlMap, restSfUrlMap] = await Promise.all([
        batchSignUrls(sb, "driver-documents", drvDocPaths),
        batchSignUrls(sb, "driver-avatars", fDrivers.map((d)=>d.profile_image).filter((p)=>p && !String(p).startsWith("https://"))),
        batchSignUrls(sb, "restaurant-storefronts", restSfPaths)
      ]);
      const pDocByDrv = new Map(fDrvDocs.map((d)=>[d.driver_id, d.storage_path]));
      const sfDocByRest = new Map(fRestDocs.map((d)=>[d.restaurant_id, d.secure_storage_path]));
      const restMeta = new Map(fRests.map((r)=>{
        const sfPath = sfDocByRest.get(r.id);
        const sfUrl = (sfPath ? restSfUrlMap.get(sfPath) || "" : "") || (r.logo_storage_path ? restSfUrlMap.get(r.logo_storage_path) || "" : "");
        const logoUrl = (r.logo_url && String(r.logo_url).startsWith("https://") ? r.logo_url : "") || (r.logo_storage_path ? restSfUrlMap.get(r.logo_storage_path) || "" : "") || sfUrl || "";
        return [r.id, { name_ar: r.name_ar || "مطعم", logo_url: logoUrl, storefront_url: sfUrl, phone: r.contact_phone || "" }];
      }));
      const brById = new Map();
      const brByRest = new Map();
      for (const b of fBranches){
        brById.set(b.id, b);
        const arr = brByRest.get(b.restaurant_id) || [];
        arr.push(b);
        brByRest.set(b.restaurant_id, arr);
      }
      const enrichedBranches = fBranches.map((b)=>{
        const rm = restMeta.get(b.restaurant_id);
        return {
          ...b,
          restaurant_name: rm?.name_ar || "مطعم",
          restaurant_logo_url: rm?.logo_url || "",
          restaurant_storefront_url: rm?.storefront_url || ""
        };
      });
      const enrichedActiveOrders = fOrders.map((o)=>{
        const rm = restMeta.get(o.restaurant_id);
        const rBrs = brByRest.get(o.restaurant_id) || [];
        const br = (o.branch_id ? brById.get(o.branch_id) : null) || rBrs.find((x)=>x.is_primary) || rBrs[0] || null;
        return {
          ...o,
          pickup_latitude: o.pickup_latitude ?? br?.pickup_latitude ?? null,
          pickup_longitude: o.pickup_longitude ?? br?.pickup_longitude ?? null,
          restaurant_name: rm?.name_ar || "مطعم",
          restaurant_logo_url: rm?.logo_url || "",
          restaurant_storefront_url: rm?.storefront_url || ""
        };
      });
      const actByDrv = new Map();
      for (const o of enrichedActiveOrders){
        if (o.assigned_driver_id && ACTIVE_ORDER_STATUSES.has(o.status)) {
          const arr = actByDrv.get(o.assigned_driver_id) || [];
          arr.push(o);
          actByDrv.set(o.assigned_driver_id, arr);
        }
      }
      const locMap = new Map((locsRes.data || []).map((l)=>[
          l.driver_id,
          l
        ]));
      const liveDrivers = fDrivers.map((d)=>{
        const pStr = String(d.profile_image || "");
        const isGoogle = pStr.includes("googleusercontent.com");
        const directRes = pStr.startsWith("https://") ? pStr : drvDocUrlMap.get(pStr) || drvAvUrlMap.get(pStr) || "";
        const docPath = pDocByDrv.get(d.id);
        const docUrl = docPath ? drvDocUrlMap.get(docPath) || "" : "";
        const act = actByDrv.get(d.id) || [];
        return {
          ...d,
          avatar_url: (!isGoogle && directRes) || docUrl || directRes || "",
          personal_photo_url: docUrl || (!isGoogle ? directRes : "") || directRes || "",
          active_orders: act,
          active_orders_count: act.length,
          radar_locked_by_limit: act.length >= 2,
          location: locMap.get(d.id) || null
        };
      });
      return jsonResp({
        ok: true,
        serverTime: new Date().toISOString(),
        sessionToken: auth.sessionToken || "",
        sessionExp: auth.sessionExp || 0,
        drivers: liveDrivers,
        activeOrders: enrichedActiveOrders,
        branches: enrichedBranches,
        zones: zonesRes.data || [],
        cities: citiesRes.data || []
      });
    }
    // --- DRIVERS & DOCS ---
    if (action === "driver_review") {
      const driverId = String(body.driverId || "");
      const decision = String(body.status || "").toLowerCase();
      const note = String(body.note || "").trim();
      if (!driverId) return jsonResp({
        ok: false,
        error: "MISSING_DRIVER_ID"
      }, 400);
      const mapStatus = {
        approved: {
          acc: "approved",
          ver: "verified",
          req: "APPROVED",
          allowResub: false
        },
        rejected: {
          acc: "rejected",
          ver: "rejected",
          req: "REJECTED",
          allowResub: true
        },
        needs_correction: {
          acc: "pending",
          ver: "pending",
          req: "NEEDS_CORRECTION",
          allowResub: true
        },
        suspended: {
          acc: "suspended",
          ver: "pending",
          req: "SUSPENDED",
          allowResub: false
        },
        pending: {
          acc: "pending",
          ver: "pending",
          req: "PENDING_REVIEW",
          allowResub: true
        }
      };
      const target = mapStatus[decision];
      if (!target) return jsonResp({
        ok: false,
        error: "INVALID_STATUS"
      }, 400);
      const driverPatch = {
        account_status: target.acc,
        verification_status: target.ver
      };
      if (decision === "suspended" || decision === "rejected") {
        driverPatch.availability_status = "offline";
      }
      const { data: drv, error: dErr } = await sb.from("drivers").update(driverPatch).eq("id", driverId).select("full_name").maybeSingle();
      if (dErr) return jsonResp({
        ok: false,
        error: dErr.message
      }, 400);
      const { data: latestReq } = await sb.from("driver_registration_requests").select("id").eq("driver_id", driverId).order("submission_number", {
        ascending: false
      }).limit(1).maybeSingle();
      if (latestReq?.id) {
        await sb.from("driver_registration_requests").update({
          status: target.req,
          administrator_notes_ar: note || null,
          allow_resubmission: target.allowResub,
          reviewed_at: new Date().toISOString()
        }).eq("id", latestReq.id);
      }
      if (decision === "approved") {
        await sb.from("driver_documents").update({
          verification_status: "verified",
          rejection_reason: null
        }).eq("driver_id", driverId);
      } else if (decision === "rejected" && note) {
        await sb.from("driver_documents").update({
          verification_status: "rejected",
          rejection_reason: note
        }).eq("driver_id", driverId).eq("verification_status", "pending");
      }
      if (body.ban_auth_user === true) {
        await revokeAndBanAuthUser(sb, driverId, true, note || "تم حظر حساب المندوب وإيقافه من الإدارة");
      } else if (decision === "approved" && body.unban_auth_user !== false) {
        await revokeAndBanAuthUser(sb, driverId, false);
      }
      await logAudit(sb, me, "المناديب", `تحديث حالة مندوب (${decision})`, drv?.full_name || driverId, note);
      return jsonResp({
        ok: true
      });
    }
    if (action === "driver_update") {
      const driverId = String(body.driverId || "");
      if (!driverId) return jsonResp({
        ok: false,
        error: "MISSING_DRIVER_ID"
      }, 400);
      const patch = {};
      for (const k of [
        "full_name",
        "phone",
        "vehicle_type",
        "vehicle_model",
        "vehicle_plate_number",
        "availability_status"
      ]){
        if (body[k] !== undefined) patch[k] = body[k];
      }
      const { error } = await sb.from("drivers").update(patch).eq("id", driverId);
      if (error) return jsonResp({
        ok: false,
        error: error.message
      }, 400);
      await logAudit(sb, me, "المناديب", "تعديل بيانات مندوب", String(body.full_name || driverId));
      return jsonResp({
        ok: true
      });
    }
    if (action === "driver_document_review") {
      const docId = String(body.docId || "");
      const status = String(body.status || "");
      const reason = String(body.rejection_reason || "").trim();
      if (!docId || ![
        "pending",
        "verified",
        "rejected"
      ].includes(status)) {
        return jsonResp({
          ok: false,
          error: "INVALID_DOC_REVIEW"
        }, 400);
      }
      const { data: doc, error } = await sb.from("driver_documents").update({
        verification_status: status,
        rejection_reason: status === "rejected" ? reason || "مستند غير واضح" : null
      }).eq("id", docId).select("document_type").maybeSingle();
      if (error) return jsonResp({
        ok: false,
        error: error.message
      }, 400);
      await logAudit(sb, me, "مستندات المناديب", `مراجعة مستند (${status})`, doc?.document_type || docId, reason);
      return jsonResp({
        ok: true
      });
    }
    if (action === "driver_document_delete") {
      const docId = String(body.docId || "");
      if (!docId) return jsonResp({
        ok: false,
        error: "MISSING_DOC_ID"
      }, 400);
      const { data: doc } = await sb.from("driver_documents").select("storage_path, document_type").eq("id", docId).maybeSingle();
      if (doc?.storage_path) await sb.storage.from("driver-documents").remove([
        doc.storage_path
      ]);
      const { error } = await sb.from("driver_documents").delete().eq("id", docId);
      if (error) return jsonResp({
        ok: false,
        error: error.message
      }, 400);
      await logAudit(sb, me, "مستندات المناديب", "حذف مستند وصورته نهائياً", doc?.document_type || docId);
      return jsonResp({
        ok: true
      });
    }
    if (action === "driver_delete") {
      const driverId = String(body.driverId || "");
      if (!driverId) return jsonResp({
        ok: false,
        error: "MISSING_DRIVER_ID"
      }, 400);
      const { data: drv } = await sb.from("drivers").select("full_name, profile_image").eq("id", driverId).maybeSingle();
      const { data: docs } = await sb.from("driver_documents").select("storage_path").eq("driver_id", driverId);
      const paths = (docs || []).map((d)=>d.storage_path).filter(Boolean);
      if (paths.length) await sb.storage.from("driver-documents").remove(paths);
      if (drv?.profile_image && !String(drv.profile_image).startsWith("https://")) {
        await sb.storage.from("driver-avatars").remove([drv.profile_image]);
      }
      const { data: dTickets } = await sb.from("support_tickets").select("id").eq("driver_id", driverId);
      if (dTickets?.length) {
        const tids = dTickets.map((t)=>t.id);
        const { data: tMsgs } = await sb.from("support_messages").select("audio_storage_path, image_storage_path").in("ticket_id", tids);
        const aPaths = (tMsgs || []).map((m)=>m.audio_storage_path).filter(Boolean);
        const iPaths = (tMsgs || []).map((m)=>m.image_storage_path).filter(Boolean);
        if (aPaths.length) await sb.storage.from("support-audio").remove(aPaths);
        if (iPaths.length) await sb.storage.from("support-images").remove(iPaths);
      }
      const { error: purgeErr } = await sb.rpc("rpc_admin_purge_driver", { p_driver_id: driverId });
      if (purgeErr) {
        await sb.from("delivery_orders").update({ assigned_driver_id: null }).eq("assigned_driver_id", driverId);
        await sb.from("delivery_orders").update({ cancelled_by_driver_id: null }).eq("cancelled_by_driver_id", driverId);
        await sb.from("restaurant_courier_fee_ledger").update({ driver_id: null }).eq("driver_id", driverId);
        if (dTickets?.length) {
          const tids = dTickets.map((t)=>t.id);
          await sb.from("support_typing_states").delete().in("ticket_id", tids);
          await sb.from("support_messages").delete().in("ticket_id", tids);
          await sb.from("support_tickets").delete().in("id", tids);
        }
        await sb.from("order_return_requests").delete().eq("driver_id", driverId);
        await sb.from("driver_change_requests").delete().eq("driver_id", driverId);
        await sb.from("driver_order_events").delete().eq("driver_id", driverId);
        await sb.from("driver_financial_ledger").delete().eq("driver_id", driverId);
        await sb.from("driver_weekly_settlements").delete().eq("driver_id", driverId);
        await sb.from("driver_locations").delete().eq("driver_id", driverId);
        await sb.from("driver_documents").delete().eq("driver_id", driverId);
        await sb.from("driver_registration_requests").delete().eq("driver_id", driverId);
        await sb.from("driver_profiles").delete().eq("id", driverId);
        const { error } = await sb.from("drivers").delete().eq("id", driverId);
        if (error) return jsonResp({
          ok: false,
          error: error.message
        }, 400);
      }
      if (body.delete_auth_user === true) {
        await revokeAndBanAuthUser(sb, driverId, true, "تم حذف حساب المندوب نهائياً");
        await sb.from("profiles").delete().eq("id", driverId);
        await sb.auth.admin.deleteUser(driverId).catch(()=>null);
      }
      await logAudit(sb, me, "المناديب", "حذف مندوب وجميع مستنداته نهائياً", drv?.full_name || driverId);
      return jsonResp({
        ok: true
      });
    }
    // --- RESTAURANTS, BRANCHES, DOCS & INTERNAL NOTES ---
    if (action === "restaurant_review") {
      const restaurantId = String(body.restaurantId || "");
      const status = String(body.status || "").toUpperCase();
      const note = String(body.note || "").trim();
      const valid = [
        "APPROVED",
        "REJECTED",
        "SUSPENDED",
        "NEEDS_CORRECTION",
        "PENDING_REVIEW"
      ];
      if (!restaurantId || !valid.includes(status)) return jsonResp({
        ok: false,
        error: "INVALID_STATUS"
      }, 400);
      const isActive = body.is_active !== undefined ? Boolean(body.is_active) : status === "APPROVED";
      const allowResub = body.allow_resubmission !== undefined ? Boolean(body.allow_resubmission) : status === "REJECTED" || status === "NEEDS_CORRECTION";
      const { data: rest, error } = await sb.from("restaurants").update({
        verification_status: status,
        is_active: isActive,
        allow_resubmission: allowResub
      }).eq("id", restaurantId).select("name_ar, owner_user_id").maybeSingle();
      if (error) return jsonResp({
        ok: false,
        error: error.message
      }, 400);
      const { data: latestReq } = await sb.from("registration_requests").select("id").eq("restaurant_id", restaurantId).order("created_at", {
        ascending: false
      }).limit(1).maybeSingle();
      if (latestReq?.id) {
        await sb.from("registration_requests").update({
          status,
          administrator_notes_ar: note || null,
          allow_resubmission: allowResub,
          reviewed_at: new Date().toISOString()
        }).eq("id", latestReq.id);
      }
      if (status === "APPROVED") {
        await sb.from("restaurant_documents").update({
          verification_status: "APPROVED",
          reviewed_at: new Date().toISOString()
        }).eq("restaurant_id", restaurantId);
      }
      if (rest?.owner_user_id) {
        if (body.ban_auth_user === true) {
          await revokeAndBanAuthUser(sb, rest.owner_user_id, true, note || "تم حظر المطعم وإيقاف حساب المالك من قِبل الإدارة.");
        } else if (status === "APPROVED" && body.unban_auth_user !== false) {
          await revokeAndBanAuthUser(sb, rest.owner_user_id, false);
        }
      }
      const titles = {
        APPROVED: "تم قبول وتفعيل حسابك في سِكّة!",
        REJECTED: "تحديث بخصوص طلب التسجيل",
        SUSPENDED: "تم إيقاف الحساب مؤقتاً",
        NEEDS_CORRECTION: "مطلوب تعديل بعض المستندات",
        PENDING_REVIEW: "طلبك قيد المراجعة"
      };
      await sb.from("restaurant_notifications").insert({
        restaurant_id: restaurantId,
        notification_type: "ADMIN_REVIEW",
        title_ar: titles[status] || "إشعار إداري",
        body_ar: note || titles[status] || "تم تحديث حالة حسابك من إدارة سِكّة."
      });
      await logAudit(sb, me, "الشركاء", `تحديث حالة شريك (${status})`, rest?.name_ar || restaurantId, note);
      return jsonResp({
        ok: true
      });
    }
    if (action === "restaurant_update") {
      const restaurantId = String(body.restaurantId || "");
      const patch = {};
      for (const k of [
        "name_ar",
        "category_ar",
        "contact_phone",
        "owner_full_name_ar",
        "is_active",
        "allow_resubmission"
      ]){
        if (body[k] !== undefined) patch[k] = body[k];
      }
      const { error } = await sb.from("restaurants").update(patch).eq("id", restaurantId);
      if (error) return jsonResp({
        ok: false,
        error: error.message
      }, 400);
      await logAudit(sb, me, "الشركاء", "تحديث بيانات شريك", String(body.name_ar || restaurantId));
      return jsonResp({
        ok: true
      });
    }
    if (action === "restaurant_internal_note") {
      const reqId = String(body.registrationRequestId || "");
      const note = String(body.note || "").trim();
      if (!reqId || !note) return jsonResp({
        ok: false,
        error: "MISSING_NOTE"
      }, 400);
      const { error } = await sb.from("registration_admin_internal_notes").insert({
        registration_request_id: reqId,
        internal_note: `[${me.name}] ${note}`
      });
      if (error) return jsonResp({
        ok: false,
        error: error.message
      }, 400);
      await logAudit(sb, me, "الشركاء", "إضافة ملاحظة إدارية داخلية", reqId);
      return jsonResp({
        ok: true
      });
    }
    if (action === "restaurant_document_review") {
      const docId = String(body.docId || "");
      const status = String(body.status || "").toUpperCase();
      const note = String(body.admin_note_ar || "").trim();
      if (![
        "UPLOADED_PENDING_REVIEW",
        "APPROVED",
        "NEEDS_CORRECTION",
        "REJECTED"
      ].includes(status)) {
        return jsonResp({
          ok: false,
          error: "INVALID_DOC_STATUS"
        }, 400);
      }
      const { error } = await sb.from("restaurant_documents").update({
        verification_status: status,
        admin_note_ar: note || null,
        reviewed_at: new Date().toISOString()
      }).eq("id", docId);
      if (error) return jsonResp({
        ok: false,
        error: error.message
      }, 400);
      await logAudit(sb, me, "مستندات الشركاء", `مراجعة مستند (${status})`, docId, note);
      return jsonResp({
        ok: true
      });
    }
    if (action === "restaurant_document_delete") {
      const docId = String(body.docId || "");
      const { data: doc } = await sb.from("restaurant_documents").select("secure_storage_path, document_type").eq("id", docId).maybeSingle();
      if (doc?.secure_storage_path) {
        await sb.storage.from("restaurant-documents").remove([
          doc.secure_storage_path
        ]);
        await sb.storage.from("restaurant-storefronts").remove([
          doc.secure_storage_path
        ]);
      }
      const { error } = await sb.from("restaurant_documents").delete().eq("id", docId);
      if (error) return jsonResp({
        ok: false,
        error: error.message
      }, 400);
      await logAudit(sb, me, "مستندات الشركاء", "حذف مستند شريك نهائياً", doc?.document_type || docId);
      return jsonResp({
        ok: true
      });
    }
    if (action === "restaurant_delete") {
      const restaurantId = String(body.restaurantId || "");
      const { data: rest } = await sb.from("restaurants").select("name_ar, logo_storage_path, owner_user_id").eq("id", restaurantId).maybeSingle();
      const { data: docs } = await sb.from("restaurant_documents").select("secure_storage_path").eq("restaurant_id", restaurantId);
      const paths = [
        ...(docs || []).map((d)=>d.secure_storage_path),
        rest?.logo_storage_path
      ].filter(Boolean);
      const { data: rTickets } = await sb.from("support_tickets").select("id").eq("restaurant_id", restaurantId);
      if (rTickets?.length) {
        const rtids = rTickets.map((t)=>t.id);
        const { data: rMsgs } = await sb.from("support_messages").select("audio_storage_path, image_storage_path").in("ticket_id", rtids);
        const aPaths = (rMsgs || []).map((m)=>m.audio_storage_path).filter(Boolean);
        const iPaths = (rMsgs || []).map((m)=>m.image_storage_path).filter(Boolean);
        if (aPaths.length) await sb.storage.from("support-audio").remove(aPaths);
        if (iPaths.length) await sb.storage.from("support-images").remove(iPaths);
      }
      if (paths.length) {
        await sb.storage.from("restaurant-documents").remove(paths);
        await sb.storage.from("restaurant-storefronts").remove(paths);
      }
      const { data: rOrders } = await sb.from("delivery_orders").select("id, receipt_storage_path, pickup_proof_photo_path, delivery_proof_photo_path").eq("restaurant_id", restaurantId);
      const receiptPaths = (rOrders || []).map((o)=>o.receipt_storage_path).filter(Boolean);
      const proofPaths = (rOrders || []).flatMap((o)=>[o.pickup_proof_photo_path, o.delivery_proof_photo_path]).filter(Boolean);
      if (receiptPaths.length) await sb.storage.from("order-receipts").remove(receiptPaths);
      if (proofPaths.length) await sb.storage.from("delivery-proofs").remove(proofPaths);

      const { error: purgeErr } = await sb.rpc("rpc_admin_purge_restaurant", { p_restaurant_id: restaurantId });
      if (purgeErr) {
        for (const o of rOrders || []){
          await purgeOrderSafe(sb, o.id);
        }
        if (rTickets?.length) {
          const rtids = rTickets.map((t)=>t.id);
          await sb.from("support_typing_states").delete().in("ticket_id", rtids);
          await sb.from("support_messages").delete().in("ticket_id", rtids);
          await sb.from("support_tickets").delete().in("id", rtids);
        }
        await sb.from("restaurant_courier_fee_ledger").delete().eq("restaurant_id", restaurantId);
        await sb.from("restaurant_documents").delete().eq("restaurant_id", restaurantId);
        await sb.from("restaurant_notifications").delete().eq("restaurant_id", restaurantId);
        await sb.from("registration_requests").delete().eq("restaurant_id", restaurantId);
        await sb.from("restaurant_financial_ledger").delete().eq("restaurant_id", restaurantId);
        await sb.from("weekly_settlements").delete().eq("restaurant_id", restaurantId);
        await sb.from("restaurant_branches").delete().eq("restaurant_id", restaurantId);
        const { error } = await sb.from("restaurants").delete().eq("id", restaurantId);
        if (error) return jsonResp({
          ok: false,
          error: error.message
        }, 400);
      }
      if (body.delete_auth_user === true && rest?.owner_user_id) {
        await revokeAndBanAuthUser(sb, rest.owner_user_id, true, "تم حذف حساب المطعم نهائياً");
        await sb.from("profiles").delete().eq("id", rest.owner_user_id);
        await sb.auth.admin.deleteUser(rest.owner_user_id).catch(()=>null);
      }
      await logAudit(sb, me, "الشركاء", "حذف شريك وجميع فروعه ومستنداته", rest?.name_ar || restaurantId);
      return jsonResp({
        ok: true
      });
    }
    if (action === "branch_create") {
      const { error } = await sb.from("restaurant_branches").insert({
        restaurant_id: body.restaurant_id,
        name_ar: body.name_ar,
        address_ar: body.address_ar || "",
        phone_number: body.phone_number || "",
        pickup_latitude: Number(body.pickup_latitude || 30.0444),
        pickup_longitude: Number(body.pickup_longitude || 31.2357),
        operating_hours_ar: body.operating_hours_ar || "10 ص - 2 ص",
        is_primary: Boolean(body.is_primary),
        is_active: true
      });
      if (error) return jsonResp({
        ok: false,
        error: error.message
      }, 400);
      await logAudit(sb, me, "الفروع", "إضافة فرع جديد", String(body.name_ar || ""));
      return jsonResp({
        ok: true
      });
    }
    if (action === "branch_toggle") {
      const { error } = await sb.from("restaurant_branches").update({
        is_active: Boolean(body.is_active)
      }).eq("id", body.branchId);
      if (error) return jsonResp({
        ok: false,
        error: error.message
      }, 400);
      await logAudit(sb, me, "الفروع", body.is_active ? "تفعيل فرع" : "إيقاف فرع", String(body.branchId));
      return jsonResp({
        ok: true
      });
    }
    if (action === "branch_delete") {
      const { error } = await sb.from("restaurant_branches").delete().eq("id", body.branchId);
      if (error) return jsonResp({
        ok: false,
        error: error.message
      }, 400);
      await logAudit(sb, me, "الفروع", "حذف فرع", String(body.branchId));
      return jsonResp({
        ok: true
      });
    }
    // --- WEBSITE APPLICATIONS ---
    if (action === "web_app_review") {
      const id = String(body.id || "");
      const status = String(body.status || "").toUpperCase();
      if (![
        "PENDING_REVIEW",
        "APPROVED",
        "REJECTED"
      ].includes(status)) return jsonResp({
        ok: false,
        error: "INVALID_STATUS"
      }, 400);
      const { data: app, error } = await sb.from("web_applications").update({
        status,
        admin_note_ar: String(body.admin_note_ar || "").trim() || null
      }).eq("id", id).select("full_name, business_name").maybeSingle();
      if (error) return jsonResp({
        ok: false,
        error: error.message
      }, 400);
      await logAudit(sb, me, "طلبات الموقع", `تحديث حالة طلب (${status})`, app?.business_name || app?.full_name || id);
      return jsonResp({
        ok: true
      });
    }
    if (action === "web_app_delete") {
      const id = String(body.id || "");
      const { data: app } = await sb.from("web_applications").select("documents, full_name, business_name").eq("id", id).maybeSingle();
      if (app?.documents && typeof app.documents === "object") {
        const paths = Object.values(app.documents).map((v)=>typeof v === "string" ? v : v?.path || "").filter(Boolean);
        if (paths.length) await sb.storage.from("web-application-docs").remove(paths);
      }
      const { error } = await sb.from("web_applications").delete().eq("id", id);
      if (error) return jsonResp({
        ok: false,
        error: error.message
      }, 400);
      await logAudit(sb, me, "طلبات الموقع", "حذف طلب موقع وصوره نهائياً", app?.business_name || app?.full_name || id);
      return jsonResp({
        ok: true
      });
    }
    // --- ORDERS, RECEIPTS & FINANCIAL SETTLEMENTS ---
    if (action === "order_assign_driver") {
      const orderId = String(body.orderId || "");
      const driverId = body.driverId ? String(body.driverId) : null;
      const note = body.note ? String(body.note).trim() : null;
      if (driverId) {
        const { data: assignData, error } = await sb.rpc("rpc_admin_assign_order_to_driver", {
          p_order_id: orderId,
          p_driver_id: driverId,
          p_admin_email: me.email,
          p_note: note
        });
        if (error) return jsonResp({
          ok: false,
          error: error.message
        }, 400);
        const countLabel = assignData?.active_orders_count ? ` (طلب نشط رقم ${assignData.active_orders_count})` : "";
        await logAudit(sb, me, "التعيين الفردي", `تعيين إداري تلقائي لمندوب${countLabel}`, `${assignData?.driver_name || driverId} ← ${orderId}`, note || "");
        return jsonResp({
          ok: true,
          assignment: assignData || null
        });
      } else {
        const { error } = await sb.rpc("rpc_admin_unassign_order", {
          p_order_id: orderId,
          p_admin_email: me.email,
          p_reason: note
        });
        if (error) return jsonResp({
          ok: false,
          error: error.message
        }, 400);
        await logAudit(sb, me, "التعيين الفردي", "فك إسناد المندوب وإعادة الطلب للرادار", orderId, note || "");
        return jsonResp({
          ok: true
        });
      }
    }
    if (action === "driver_change_request_review") {
      const requestId = String(body.requestId || "");
      const rawDecision = String(body.decision || "").toUpperCase();
      const note = String(body.note || "").trim();
      if (![
        "APPROVED",
        "REJECTED"
      ].includes(rawDecision)) {
        return jsonResp({
          ok: false,
          error: "INVALID_DECISION"
        }, 400);
      }
      const { data: cr, error: fetchErr } = await sb.from("driver_change_requests").select("*").eq("id", requestId).maybeSingle();
      if (fetchErr || !cr) {
        return jsonResp({
          ok: false,
          error: "CHANGE_REQUEST_NOT_FOUND"
        }, 404);
      }
      const nowIso = new Date().toISOString();
      const { error: updErr } = await sb.from("driver_change_requests").update({
        status: rawDecision,
        admin_notes_ar: note || null,
        reviewed_at: nowIso,
        updated_at: nowIso
      }).eq("id", requestId);
      if (updErr) return jsonResp({
        ok: false,
        error: updErr.message
      }, 400);
      if (rawDecision === "APPROVED") {
        const targetDocType = cr.change_type === "profile_photo" ? "personal_photo" : cr.change_type;
        if (targetDocType === "personal_photo") {
          await sb.from("drivers").update({
            profile_image: cr.proposed_storage_path,
            updated_at: nowIso
          }).eq("id", cr.driver_id);
        }
        const { data: existingDoc } = await sb.from("driver_documents").select("id").eq("driver_id", cr.driver_id).eq("document_type", targetDocType).maybeSingle();
        if (existingDoc?.id) {
          await sb.from("driver_documents").update({
            storage_path: cr.proposed_storage_path,
            mime_type: cr.mime_type || "image/jpeg",
            file_size_bytes: cr.file_size_bytes || 1,
            verification_status: "verified",
            rejection_reason: null,
            updated_at: nowIso
          }).eq("id", existingDoc.id);
        } else {
          await sb.from("driver_documents").insert({
            driver_id: cr.driver_id,
            document_type: targetDocType,
            storage_path: cr.proposed_storage_path,
            mime_type: cr.mime_type || "image/jpeg",
            file_size_bytes: cr.file_size_bytes || 1,
            verification_status: "verified"
          });
        }
      }
      await logAudit(sb, me, "المناديب", rawDecision === "APPROVED" ? `اعتماد وتطبيق تعديل (${cr.change_type})` : `رفض تعديل (${cr.change_type})`, cr.driver_id, note);
      return jsonResp({
        ok: true,
        status: rawDecision
      });
    }
    if (action === "order_update_status") {
      const orderId = String(body.orderId || "");
      const status = String(body.status || "");
      const { error } = await sb.from("delivery_orders").update({
        status
      }).eq("id", orderId);
      if (error) return jsonResp({
        ok: false,
        error: error.message
      }, 400);
      await logAudit(sb, me, "الطلبات", `تغيير حالة طلب (${status})`, orderId);
      return jsonResp({
        ok: true
      });
    }
    if (action === "order_delete") {
      const orderId = String(body.orderId || "");
      const res = await purgeOrderSafe(sb, orderId);
      if (!res.ok) return jsonResp({
        ok: false,
        error: res.error
      }, 400);
      await logAudit(sb, me, "الطلبات", "حذف طلب نهائياً", res.ord?.order_reference_number || orderId);
      return jsonResp({
        ok: true
      });
    }
    if (action === "order_proof_delete") {
      const orderId = String(body.orderId || "");
      const kind = String(body.kind || "").toLowerCase();
      if (!orderId || (kind !== "pickup" && kind !== "delivery")) {
        return jsonResp({
          ok: false,
          error: "INVALID_PROOF_DELETE_REQUEST"
        }, 400);
      }
      const { data: ord } = await sb.from("delivery_orders").select("order_number, order_reference_number, pickup_proof_photo_path, delivery_proof_photo_path").eq("id", orderId).maybeSingle();
      if (!ord) {
        return jsonResp({
          ok: false,
          error: "ORDER_NOT_FOUND"
        }, 404);
      }
      const rawPath = kind === "pickup" ? ord.pickup_proof_photo_path : ord.delivery_proof_photo_path;
      const cleanPath = normalizeBucketPath("delivery-proofs", rawPath || "");
      if (cleanPath) {
        await sb.storage.from("delivery-proofs").remove([
          cleanPath
        ]);
      }
      const nowIso = new Date().toISOString();
      const patch = kind === "pickup" ? {
        pickup_proof_photo_path: null,
        pickup_proof_purged_at: nowIso
      } : {
        delivery_proof_photo_path: null,
        delivery_proof_purged_at: nowIso
      };
      const { error } = await sb.from("delivery_orders").update(patch).eq("id", orderId);
      if (error) return jsonResp({
        ok: false,
        error: error.message
      }, 400);
      await logAudit(sb, me, "صور الإثبات", kind === "pickup" ? "حذف صورة إثبات الاستلام يدوياً" : "حذف صورة إثبات التسليم يدوياً", ord.order_reference_number || ord.order_number || orderId);
      return jsonResp({
        ok: true,
        purgedAt: nowIso
      });
    }
    if (action === "proofs_cleanup_now") {
      const retentionDays = Math.max(1, Math.min(30, Number(body.retentionDays || 3) || 3));
      const result = await runDeliveryProofsCleanup(sb, retentionDays, "admin_manual", me);
      return jsonResp(result);
    }
    if (action === "receipt_review") {
      const receiptId = String(body.receiptId || "");
      const st = String(body.verification_status || "");
      if (![
        "NOT_PROCESSED",
        "PENDING_REVIEW",
        "MATCHED",
        "MISMATCH_FLAGGED",
        "VERIFIED_BY_ADMIN"
      ].includes(st)) {
        return jsonResp({
          ok: false,
          error: "INVALID_RECEIPT_STATUS"
        }, 400);
      }
      const { error } = await sb.from("order_receipts").update({
        verification_status: st
      }).eq("id", receiptId);
      if (error) return jsonResp({
        ok: false,
        error: error.message
      }, 400);
      await logAudit(sb, me, "الفواتير", `تحديث مراجعة فاتورة (${st})`, receiptId);
      return jsonResp({
        ok: true
      });
    }
    if (action === "ledger_update") {
      const ledgerId = String(body.ledgerId || "");
      const patch = {};
      if (body.commission_status) patch.commission_status = String(body.commission_status);
      if (body.settlement_status) patch.settlement_status = String(body.settlement_status);
      const { error } = await sb.from("restaurant_financial_ledger").update(patch).eq("id", ledgerId);
      if (error) return jsonResp({
        ok: false,
        error: error.message
      }, 400);
      await logAudit(sb, me, "التسويات", "تحديث حالة قيد مالي لمطعم", ledgerId);
      return jsonResp({
        ok: true
      });
    }
    if (action === "courier_fee_update") {
      const feeId = String(body.feeId || "");
      const feeStatus = String(body.fee_status || "").toUpperCase();
      if (!feeId || !["DUE", "SETTLED", "WAIVED"].includes(feeStatus)) {
        return jsonResp({ ok: false, error: "INVALID_COURIER_FEE_UPDATE" }, 400);
      }
      const patch = {
        fee_status: feeStatus,
        settled_at: feeStatus === "SETTLED" ? new Date().toISOString() : null
      };
      if (body.note_ar !== undefined) patch.note_ar = String(body.note_ar || "").trim() || null;
      const { error } = await sb.from("restaurant_courier_fee_ledger").update(patch).eq("id", feeId);
      if (error) return jsonResp({ ok: false, error: error.message }, 400);
      await logAudit(sb, me, "عمولة المندوب", `تحديث قيد عمولة مندوب (${feeStatus})`, feeId);
      return jsonResp({ ok: true });
    }
    if (action === "courier_fee_settle_restaurant") {
      const restaurantId = String(body.restaurantId || "");
      if (!restaurantId) return jsonResp({ ok: false, error: "MISSING_RESTAURANT_ID" }, 400);
      const nowIso = new Date().toISOString();
      const { data: updatedRows, error } = await sb.from("restaurant_courier_fee_ledger").update({
        fee_status: "SETTLED",
        settled_at: nowIso,
        note_ar: String(body.note_ar || "تمت تصفية مستحقات المناديب للمطعم").trim()
      }).eq("restaurant_id", restaurantId).eq("fee_status", "DUE").select("id, fee_amount_egp");
      if (error) return jsonResp({ ok: false, error: error.message }, 400);
      const settledCount = (updatedRows || []).length;
      const settledSum = (updatedRows || []).reduce((acc, r)=>acc + Number(r.fee_amount_egp || 0), 0);
      await logAudit(sb, me, "عمولة المندوب", `تصفية مستحقات المناديب (${settledCount} أوردر / ${settledSum} ج.م)`, restaurantId);
      return jsonResp({ ok: true, settledCount, settledSum });
    }
    if (action === "settlement_update") {
      const table = body.kind === "driver" ? "driver_weekly_settlements" : "weekly_settlements";
      const status = String(body.status || "");
      if (![
        "OPEN",
        "PENDING_REVIEW",
        "SETTLED",
        "DISPUTED"
      ].includes(status)) {
        return jsonResp({
          ok: false,
          error: "INVALID_SETTLEMENT_STATUS"
        }, 400);
      }
      const patch = {
        status
      };
      if (body.kind === "driver" && status === "SETTLED") patch.settled_at = new Date().toISOString();
      const { error } = await sb.from(table).update(patch).eq("id", body.settlementId);
      if (error) return jsonResp({
        ok: false,
        error: error.message
      }, 400);
      await logAudit(sb, me, "التسويات", `تحديث تسوية (${status})`, String(body.settlementId));
      return jsonResp({
        ok: true
      });
    }
    if (action === "settlement_delete") {
      const table = body.kind === "driver" ? "driver_weekly_settlements" : "weekly_settlements";
      const { error } = await sb.from(table).delete().eq("id", body.settlementId);
      if (error) return jsonResp({
        ok: false,
        error: error.message
      }, 400);
      await logAudit(sb, me, "التسويات", "حذف تسوية أسبوعية", String(body.settlementId));
      return jsonResp({
        ok: true
      });
    }
    // --- OPERATING CITIES & ZONES ---
    if (action === "city_create") {
      const nameAr = String(body.name_ar || "").trim();
      if (!nameAr) return jsonResp({
        ok: false,
        error: "MISSING_CITY_NAME"
      }, 400);
      const { data, error } = await sb.from("operating_cities").insert({
        name_ar: nameAr,
        governorate_ar: String(body.governorate_ar || "القاهرة").trim(),
        center_lat: Number(body.center_lat || 30.0444),
        center_lng: Number(body.center_lng || 31.2357),
        default_zoom: Math.max(8, Math.min(18, Math.round(Number(body.default_zoom || 13)))),
        is_active: body.is_active !== false,
        restaurants_enabled: body.restaurants_enabled !== false,
        delivery_enabled: body.delivery_enabled !== false,
        sort_order: Number(body.sort_order || 100)
      }).select("*").single();
      if (error) return jsonResp({
        ok: false,
        error: error.message
      }, 400);
      await logAudit(sb, me, "المدن والمناطق", "إضافة مدينة/مكان عمل جديد", data.name_ar, data.governorate_ar);
      return jsonResp({
        ok: true,
        city: data
      });
    }
    if (action === "city_update" || action === "city_toggle") {
      const cityId = String(body.cityId || "");
      if (!cityId) return jsonResp({
        ok: false,
        error: "MISSING_CITY_ID"
      }, 400);
      const patch = {
        updated_at: new Date().toISOString()
      };
      for (const k of [
        "name_ar",
        "governorate_ar",
        "center_lat",
        "center_lng",
        "default_zoom",
        "is_active",
        "restaurants_enabled",
        "delivery_enabled",
        "sort_order"
      ]){
        if (body[k] !== undefined) patch[k] = body[k];
      }
      const { data, error } = await sb.from("operating_cities").update(patch).eq("id", cityId).select("*").maybeSingle();
      if (error) return jsonResp({
        ok: false,
        error: error.message
      }, 400);
      await logAudit(sb, me, "المدن والمناطق", "تحديث حالة/بيانات مدينة تشغيل", data?.name_ar || cityId);
      return jsonResp({
        ok: true,
        city: data || null
      });
    }
    if (action === "city_delete") {
      const cityId = String(body.cityId || "");
      if (!cityId) return jsonResp({
        ok: false,
        error: "MISSING_CITY_ID"
      }, 400);
      await sb.from("operating_zones").update({
        city_id: null
      }).eq("city_id", cityId);
      const { error } = await sb.from("operating_cities").delete().eq("id", cityId);
      if (error) return jsonResp({
        ok: false,
        error: error.message
      }, 400);
      await logAudit(sb, me, "المدن والمناطق", "حذف مدينة تشغيل", cityId);
      return jsonResp({
        ok: true
      });
    }
    if (action === "zone_create") {
      const cityId = body.city_id && /^[0-9a-f-]{36}$/i.test(String(body.city_id)) ? String(body.city_id) : null;
      const { data, error } = await sb.from("operating_zones").insert({
        name_ar: String(body.name_ar || "منطقة جديدة").trim(),
        city_ar: String(body.city_ar || "القاهرة").trim(),
        city_id: cityId,
        notes_ar: body.notes_ar ? String(body.notes_ar).trim() : null,
        polygon: Array.isArray(body.polygon) ? body.polygon : [],
        area_km2: Number(body.area_km2 || 0),
        color: String(body.color || "#673B91"),
        is_active: body.is_active !== false,
        restaurants_enabled: body.restaurants_enabled !== false,
        delivery_enabled: body.delivery_enabled !== false
      }).select("*").single();
      if (error) return jsonResp({
        ok: false,
        error: error.message
      }, 400);
      await logAudit(sb, me, "المناطق", "رسم وحفظ منطقة تشغيل", data.name_ar);
      return jsonResp({
        ok: true,
        zone: data
      });
    }
    if (action === "zone_toggle" || action === "zone_update") {
      const zoneId = String(body.zoneId || "");
      const patch = {
        updated_at: new Date().toISOString()
      };
      for (const k of [
        "name_ar",
        "city_ar",
        "city_id",
        "notes_ar",
        "polygon",
        "area_km2",
        "color",
        "is_active",
        "restaurants_enabled",
        "delivery_enabled"
      ]){
        if (body[k] !== undefined) patch[k] = k === "city_id" && !body[k] ? null : body[k];
      }
      const { data, error } = await sb.from("operating_zones").update(patch).eq("id", zoneId).select("*").maybeSingle();
      if (error) return jsonResp({
        ok: false,
        error: error.message
      }, 400);
      await logAudit(sb, me, "المناطق", "تحديث حالة منطقة تشغيل", data?.name_ar || zoneId);
      return jsonResp({
        ok: true,
        zone: data || null
      });
    }
    if (action === "zone_delete") {
      const zoneId = String(body.zoneId || "");
      const { error } = await sb.from("operating_zones").delete().eq("id", zoneId);
      if (error) return jsonResp({
        ok: false,
        error: error.message
      }, 400);
      await logAudit(sb, me, "المناطق", "حذف منطقة تشغيل", zoneId);
      return jsonResp({
        ok: true
      });
    }
    // --- APP CONTROLS, CMS, RELEASES & PLATFORM SETTINGS ---
    if (action === "app_controls_save") {
      if (body.appControls && typeof body.appControls === "object") {
        const ac = body.appControls;
        const patch = {};
        for (const k of [
          "sekka_food_enabled",
          "sekka_restaurants_enabled",
          "sekka_delivery_enabled",
          "website_enabled",
          "allow_driver_registration",
          "allow_restaurant_registration",
          "maintenance_message_ar",
          "announcement_enabled",
          "announcement_text_ar",
          "website_cms",
          "app_releases"
        ]){
          if (ac[k] !== undefined) patch[k] = ac[k];
        }
        if (Object.keys(patch).length) {
          const { error } = await sb.from("app_controls").upsert({
            id: 1,
            ...patch
          });
          if (error) return jsonResp({
            ok: false,
            error: error.message
          }, 400);
        }
      }
      if (body.platformSettings && typeof body.platformSettings === "object") {
        const ps = body.platformSettings;
        const psPatch = {};
        if (ps.min_delivery_fee !== undefined) psPatch.min_delivery_fee = Math.max(50, Number(ps.min_delivery_fee));
        if (ps.base_distance_km !== undefined) psPatch.base_distance_km = Math.max(0, Number(ps.base_distance_km));
        if (ps.price_per_extra_km !== undefined) psPatch.price_per_extra_km = Math.max(0, Number(ps.price_per_extra_km));
        if (ps.restaurant_courier_fee_egp !== undefined) {
          psPatch.restaurant_courier_fee_egp = Math.max(0, Number(ps.restaurant_courier_fee_egp || 0));
        }
        if (ps.restaurant_commission_percent !== undefined) {
          psPatch.restaurant_commission_percent = ps.restaurant_commission_percent === "" || ps.restaurant_commission_percent === null ? null : Number(ps.restaurant_commission_percent);
        }
        if (ps.driver_commission_percent !== undefined) {
          psPatch.driver_commission_percent = ps.driver_commission_percent === "" || ps.driver_commission_percent === null ? null : Number(ps.driver_commission_percent);
        }
        if (ps.invoice_collection_policy && [
          "PENDING_DECISION",
          "DRIVER_COLLECTS_FOR_RESTAURANT",
          "RESTAURANT_SETTLED_DIRECTLY"
        ].includes(ps.invoice_collection_policy)) {
          psPatch.invoice_collection_policy = ps.invoice_collection_policy;
        }
        if (Object.keys(psPatch).length) {
          const { error } = await sb.from("platform_settings").update(psPatch).eq("id", 1);
          if (error && psPatch.restaurant_courier_fee_egp !== undefined && String(error.message || "").includes("restaurant_courier_fee_egp")) {
            delete psPatch.restaurant_courier_fee_egp;
            if (Object.keys(psPatch).length) {
              const { error: err2 } = await sb.from("platform_settings").update(psPatch).eq("id", 1);
              if (err2) return jsonResp({ ok: false, error: err2.message }, 400);
            }
          } else if (error) {
            return jsonResp({
              ok: false,
              error: error.message
            }, 400);
          }
        }
      }
      await logAudit(sb, me, "التطبيقات والموقع", String(body.auditNote || "تحديث إعدادات التشغيل"), "النظام");
      return jsonResp({
        ok: true
      });
    }
    if (action === "app_release_signed_upload") {
      const appKey = body.appKey === "deliveryApp" ? "delivery" : "partner";
      const safeName = String(body.fileName || "sekka.apk").replace(/[^a-zA-Z0-9._-]/g, "_");
      const path = `${appKey}/${Date.now()}_${safeName}`;
      const { data, error } = await sb.storage.from("app-releases").createSignedUploadUrl(path);
      if (error || !data) return jsonResp({
        ok: false,
        error: error?.message || "UPLOAD_URL_FAILED"
      }, 400);
      const pub = sb.storage.from("app-releases").getPublicUrl(path);
      return jsonResp({
        ok: true,
        path,
        signedUrl: data.signedUrl,
        token: data.token,
        publicUrl: pub.data.publicUrl
      });
    }
    // --- SUPPORT & NOTIFICATIONS ---
    if (action === "support_poll") {
      const ticketId = body.ticketId ? String(body.ticketId) : "";
      const markRead = Boolean(body.markRead);
      if (ticketId && markRead) {
        await sb.from("support_messages").update({
          is_read: true
        }).eq("ticket_id", ticketId).neq("sender_role", "support").eq("is_read", false);
      }
      const [tRes, mRes, typRes, drvRes, dDocsRes, restRes, rDocsRes] = await Promise.all([
        sb.from("support_tickets").select("*").order("updated_at", {
          ascending: false
        }).limit(200),
        ticketId ? sb.from("support_messages").select("*").eq("ticket_id", ticketId).order("created_at", {
          ascending: true
        }).limit(500) : sb.from("support_messages").select("id, ticket_id, sender_role, message_text, message_type, image_storage_path, audio_storage_path, audio_duration_sec, audio_mime_type, is_read, created_at").order("created_at", {
          ascending: true
        }).limit(1500),
        sb.from("support_typing_states").select("*").limit(300),
        sb.from("drivers").select("id, full_name, phone, driver_code, profile_image, availability_status, account_status").limit(500),
        sb.from("driver_documents").select("driver_id, document_type, storage_path").eq("document_type", "personal_photo").limit(500),
        sb.from("restaurants").select("id, name_ar, contact_phone, logo_url, logo_storage_path, verification_status").limit(500),
        sb.from("restaurant_documents").select("restaurant_id, document_type, secure_storage_path").eq("document_type", "STOREFRONT_PHOTO").limit(500)
      ]);
      const pTickets = tRes.data || [];
      const pMsgs = mRes.data || [];
      const pTyping = typRes.data || [];
      const pDrivers = drvRes.data || [];
      const pDriverDocs = dDocsRes.data || [];
      const pRests = restRes.data || [];
      const pRestDocs = rDocsRes.data || [];
      const audioPaths = pMsgs.filter((m)=>m.audio_storage_path).map((m)=>m.audio_storage_path);
      const imagePaths = pMsgs.filter((m)=>m.image_storage_path).map((m)=>m.image_storage_path);
      const drvPaths = [
        ...pDriverDocs.map((d)=>d.storage_path),
        ...pDrivers.map((d)=>d.profile_image)
      ].filter((p)=>p && !String(p).startsWith("https://"));
      const restPaths = [
        ...pRestDocs.map((d)=>d.secure_storage_path),
        ...pRests.map((r)=>r.logo_storage_path)
      ].filter(Boolean);
      const [audioUrlMap, imageUrlMap, dDocUrlMap, dAvUrlMap, rSfUrlMap] = await Promise.all([
        batchSignUrls(sb, "support-audio", audioPaths),
        batchSignUrls(sb, "support-images", imagePaths),
        batchSignUrls(sb, "driver-documents", drvPaths),
        batchSignUrls(sb, "driver-avatars", pDrivers.map((d)=>d.profile_image).filter((p)=>p && !String(p).startsWith("https://"))),
        batchSignUrls(sb, "restaurant-storefronts", restPaths)
      ]);
      const personalDocByDrv = new Map(pDriverDocs.map((d)=>[d.driver_id, d.storage_path]));
      const sfDocByRest = new Map(pRestDocs.map((d)=>[d.restaurant_id, d.secure_storage_path]));
      const drvInfoMap = new Map(pDrivers.map((d)=>{
        const pStr = String(d.profile_image || "");
        const isGoogle = pStr.includes("googleusercontent.com");
        const directRes = pStr.startsWith("https://") ? pStr : dDocUrlMap.get(pStr) || dAvUrlMap.get(pStr) || "";
        const docPath = personalDocByDrv.get(d.id);
        const docUrl = docPath ? dDocUrlMap.get(docPath) || "" : "";
        return [d.id, {
          name: d.full_name || "مندوب",
          phone: d.phone || "",
          avatar_url: (!isGoogle && directRes) || docUrl || directRes || ""
        }];
      }));
      const restInfoMap = new Map(pRests.map((r)=>{
        const sfPath = sfDocByRest.get(r.id);
        const sfUrl = (sfPath ? rSfUrlMap.get(sfPath) || "" : "") || (r.logo_storage_path ? rSfUrlMap.get(r.logo_storage_path) || "" : "");
        const logoUrl = (r.logo_url && String(r.logo_url).startsWith("https://") ? r.logo_url : "") || (r.logo_storage_path ? rSfUrlMap.get(r.logo_storage_path) || "" : "") || sfUrl || "";
        return [r.id, {
          name: r.name_ar || "مطعم",
          phone: r.contact_phone || "",
          logo_url: logoUrl,
          storefront_url: sfUrl
        }];
      }));
      const TYPING_STALE_MS = 12000;
      const nowMs = Date.now();
      const typingMap = new Map();
      for (const row of pTyping){
        const active = Boolean(row.is_typing) && row.updated_at && (nowMs - Date.parse(row.updated_at) < TYPING_STALE_MS);
        const cur = typingMap.get(row.ticket_id) || { driver: false, restaurant: false, support: false };
        if (row.actor_role === "driver") cur.driver = active;
        else if (row.actor_role === "restaurant") cur.restaurant = active;
        else cur.support = active;
        typingMap.set(row.ticket_id, cur);
      }
      const msgsByTid = new Map();
      for (const m of pMsgs){
        const arr = msgsByTid.get(m.ticket_id) || [];
        arr.push({
          ...m,
          message_type: m.message_type || (m.image_storage_path ? "image" : (m.audio_storage_path ? "audio" : "text")),
          image_signed_url: m.image_storage_path ? imageUrlMap.get(m.image_storage_path) || "" : "",
          audio_signed_url: m.audio_storage_path ? audioUrlMap.get(m.audio_storage_path) || "" : ""
        });
        msgsByTid.set(m.ticket_id, arr);
      }
      let unreadByTid = new Map();
      if (ticketId) {
        const { data: unreadRows } = await sb.from("support_messages").select("ticket_id").neq("sender_role", "support").eq("is_read", false).limit(1000);
        for (const r of unreadRows || []){
          unreadByTid.set(r.ticket_id, (unreadByTid.get(r.ticket_id) || 0) + 1);
        }
      }
      const outTickets = pTickets.map((t)=>{
        const isRest = t.participant_type === "restaurant" || (!!t.restaurant_id && !t.driver_id);
        const dInfo = t.driver_id ? drvInfoMap.get(t.driver_id) : null;
        const rInfo = t.restaurant_id ? restInfoMap.get(t.restaurant_id) : null;
        const typ = typingMap.get(t.id) || { driver: false, restaurant: false, support: false };
        const tMsgs = msgsByTid.get(t.id);
        const unreadCount = ticketId ? (unreadByTid.get(t.id) || 0) : (tMsgs || []).filter((m)=>m.sender_role !== "support" && !m.is_read).length;
        return {
          ...t,
          participant_type: isRest ? "restaurant" : "driver",
          restaurant_name: rInfo?.name || (t.restaurant_id ? "مطعم" : ""),
          restaurant_logo_url: rInfo?.logo_url || "",
          restaurant_storefront_url: rInfo?.storefront_url || "",
          driver_name: dInfo?.name || (t.driver_id ? "مندوب" : ""),
          driver_avatar_url: dInfo?.avatar_url || "",
          participant_name: isRest ? (rInfo?.name || "مطعم") : (dInfo?.name || "مندوب"),
          participant_avatar_url: isRest ? (rInfo?.logo_url || rInfo?.storefront_url || "") : (dInfo?.avatar_url || ""),
          participant_phone: isRest ? (rInfo?.phone || "") : (dInfo?.phone || ""),
          driver_is_typing: typ.driver,
          restaurant_is_typing: typ.restaurant,
          admin_is_typing: typ.support,
          unread_count: unreadCount,
          ...(tMsgs ? { messages: tMsgs } : {})
        };
      });
      return jsonResp({
        ok: true,
        serverTime: new Date().toISOString(),
        ticketId: ticketId || null,
        tickets: outTickets,
        messages: ticketId ? (msgsByTid.get(ticketId) || []) : null
      });
    }
    if (action === "support_typing") {
      const ticketId = String(body.ticketId || "");
      if (!ticketId) return jsonResp({
        ok: false,
        error: "MISSING_TICKET_ID"
      }, 400);
      const isTyping = Boolean(body.isTyping);
      const { error } = await sb.from("support_typing_states").upsert({
        ticket_id: ticketId,
        actor_role: "support",
        is_typing: isTyping,
        updated_at: new Date().toISOString()
      }, {
        onConflict: "ticket_id,actor_role"
      });
      if (error) return jsonResp({
        ok: false,
        error: error.message
      }, 400);
      return jsonResp({
        ok: true
      });
    }
    if (action === "support_audio_upload_url") {
      const ticketId = String(body.ticketId || "").replace(/[^a-zA-Z0-9-]/g, "");
      if (!ticketId) return jsonResp({
        ok: false,
        error: "MISSING_TICKET_ID"
      }, 400);
      const mimeType = String(body.mimeType || "audio/webm").toLowerCase().split(";")[0].trim();
      const extMap = {
        "audio/webm": "webm",
        "video/webm": "webm",
        "audio/ogg": "ogg",
        "audio/mp4": "m4a",
        "audio/x-m4a": "m4a",
        "audio/aac": "aac",
        "audio/mpeg": "mp3",
        "audio/wav": "wav"
      };
      const ext = extMap[mimeType] || "webm";
      const path = `admin/${ticketId}/${Date.now()}.${ext}`;
      const { data, error } = await sb.storage.from("support-audio").createSignedUploadUrl(path);
      if (error || !data) return jsonResp({
        ok: false,
        error: error?.message || "AUDIO_UPLOAD_URL_FAILED"
      }, 400);
      return jsonResp({
        ok: true,
        path,
        signedUrl: data.signedUrl,
        token: data.token,
        mimeType
      });
    }
    if (action === "support_get_or_create_ticket") {
      const pType = String(body.participantType || "").toLowerCase() === "restaurant" ? "restaurant" : "driver";
      const pId = String(body.participantId || "");
      if (!pId) return jsonResp({ ok: false, error: "MISSING_PARTICIPANT_ID" }, 400);
      const col = pType === "restaurant" ? "restaurant_id" : "driver_id";
      const { data: existing } = await sb.from("support_tickets").select("*").eq(col, pId).order("updated_at", { ascending: false }).limit(1).maybeSingle();
      let ticketRow = existing || null;
      const nowIso = new Date().toISOString();
      if (ticketRow) {
        if (ticketRow.status !== "open") {
          const { data: reopened } = await sb.from("support_tickets").update({ status: "open", updated_at: nowIso }).eq("id", ticketRow.id).select("*").maybeSingle();
          if (reopened) ticketRow = reopened;
        }
      } else {
        const subjectDefault = pType === "restaurant" ? "محادثة دعم مع المطعم" : "محادثة دعم مع المندوب";
        const insRow = pType === "restaurant"
          ? { participant_type: "restaurant", restaurant_id: pId, driver_id: null, subject: String(body.subject || subjectDefault), status: "open" }
          : { participant_type: "driver", driver_id: pId, restaurant_id: null, subject: String(body.subject || subjectDefault), status: "open" };
        const { data: created, error: insErr } = await sb.from("support_tickets").insert(insRow).select("*").single();
        if (insErr || !created) {
          return jsonResp({ ok: false, error: insErr?.message || "TICKET_CREATE_FAILED" }, 400);
        }
        ticketRow = created;
        await logAudit(sb, me, "الدعم الفني", pType === "restaurant" ? "بدء تذكرة دعم جديدة لمطعم" : "بدء تذكرة دعم جديدة لمندوب", pId);
      }
      let participantName = pType === "restaurant" ? "مطعم" : "مندوب";
      let participantPhone = "";
      if (pType === "restaurant") {
        const { data: rInfo } = await sb.from("restaurants").select("name_ar, contact_phone").eq("id", pId).maybeSingle();
        if (rInfo) {
          participantName = rInfo.name_ar || participantName;
          participantPhone = rInfo.contact_phone || "";
        }
      } else {
        const { data: dInfo } = await sb.from("drivers").select("full_name, phone").eq("id", pId).maybeSingle();
        if (dInfo) {
          participantName = dInfo.full_name || participantName;
          participantPhone = dInfo.phone || "";
        }
      }
      return jsonResp({
        ok: true,
        ticket: {
          ...ticketRow,
          participant_type: pType,
          participant_name: participantName,
          participant_phone: participantPhone,
          restaurant_name: pType === "restaurant" ? participantName : "",
          driver_name: pType === "driver" ? participantName : "",
          messages: [],
          unread_count: 0
        }
      });
    }
    if (action === "support_image_upload_url") {
      const ticketId = String(body.ticketId || "").replace(/[^a-zA-Z0-9-]/g, "");
      if (!ticketId) return jsonResp({ ok: false, error: "MISSING_TICKET_ID" }, 400);
      const mimeType = String(body.mimeType || "image/jpeg").toLowerCase().split(";")[0].trim();
      const extMap = { "image/jpeg": "jpg", "image/jpg": "jpg", "image/png": "png", "image/webp": "webp" };
      const ext = extMap[mimeType] || "jpg";
      const path = `admin/${ticketId}/${Date.now()}.${ext}`;
      const { data, error } = await sb.storage.from("support-images").createSignedUploadUrl(path);
      if (error || !data) return jsonResp({ ok: false, error: error?.message || "IMAGE_UPLOAD_URL_FAILED" }, 400);
      return jsonResp({ ok: true, path, signedUrl: data.signedUrl, token: data.token, mimeType });
    }
    if (action === "support_reply") {
      const ticketId = String(body.ticketId || "");
      const msgType = String(body.message_type || (body.image_storage_path ? "image" : (body.audio_storage_path ? "audio" : "text"))).toLowerCase();
      const audioPath = body.audio_storage_path ? normalizeBucketPath("support-audio", String(body.audio_storage_path)) : "";
      const imagePath = body.image_storage_path ? normalizeBucketPath("support-images", String(body.image_storage_path)) : "";
      const rawText = String(body.message_text || "").trim();
      const text = rawText || (msgType === "audio" ? "رسالة صوتية" : (msgType === "image" ? "صورة مرفقة" : ""));
      if (!ticketId || (msgType === "text" && !text) || (msgType === "audio" && !audioPath) || (msgType === "image" && !imagePath)) {
        return jsonResp({
          ok: false,
          error: "EMPTY_MESSAGE"
        }, 400);
      }
      const insertRow = {
        ticket_id: ticketId,
        sender_id: null,
        sender_role: "support",
        message_text: text,
        message_type: ["audio", "image"].includes(msgType) ? msgType : "text",
        audio_storage_path: msgType === "audio" ? audioPath : null,
        image_storage_path: msgType === "image" ? imagePath : null,
        audio_duration_sec: msgType === "audio" && body.audio_duration_sec !== undefined ? Math.max(0, Number(body.audio_duration_sec) || 0) : null,
        audio_mime_type: msgType === "audio" ? String(body.audio_mime_type || "audio/webm").split(";")[0].trim() : null,
        is_read: false
      };
      const { data: insertedMsg, error } = await sb.from("support_messages").insert(insertRow).select("*").single();
      if (error) return jsonResp({
        ok: false,
        error: error.message
      }, 400);
      // إيقاف مؤشر الكتابة لدى المشرف فور الإرسال
      await sb.from("support_typing_states").upsert({
        ticket_id: ticketId,
        actor_role: "support",
        is_typing: false,
        updated_at: new Date().toISOString()
      }, {
        onConflict: "ticket_id,actor_role"
      });
      const { data: tRow } = await sb.from("support_tickets").select("participant_type, restaurant_id, driver_id").eq("id", ticketId).maybeSingle();
      await sb.from("support_tickets").update({
        status: "open",
        updated_at: new Date().toISOString()
      }).eq("id", ticketId);
      if (tRow?.restaurant_id) {
        await sb.from("restaurant_notifications").insert({
          restaurant_id: tRow.restaurant_id,
          notification_type: "ADMIN_NOTICE",
          title_ar: msgType === "audio" ? "رسالة صوتية من دعم سِكّة" : (msgType === "image" ? "صورة جديدة من دعم سِكّة" : "رد جديد من دعم سِكّة"),
          body_ar: msgType === "audio" ? "استمع للرسالة الصوتية من داخل شاشة الدعم الفني." : (msgType === "image" ? (rawText || "أرسل الدعم صورة توضيحية داخل المحادثة.") : text.slice(0, 220)),
          related_entity_type: "SUPPORT",
          related_entity_id: ticketId
        });
      }
      let audioSignedUrl = "";
      let imageSignedUrl = "";
      if (audioPath) {
        const sMap = await batchSignUrls(sb, "support-audio", [audioPath]);
        audioSignedUrl = sMap.get(audioPath) || "";
      }
      if (imagePath) {
        const iMap = await batchSignUrls(sb, "support-images", [imagePath]);
        imageSignedUrl = iMap.get(imagePath) || "";
      }
      await logAudit(sb, me, "الدعم الفني", msgType === "audio" ? (tRow?.restaurant_id ? "إرسال رسالة صوتية لمطعم" : "إرسال رسالة صوتية لمندوب") : (msgType === "image" ? "إرسال صورة في الدعم الفني" : (tRow?.restaurant_id ? "رد على تذكرة مطعم" : "رد على تذكرة مندوب")), ticketId);
      return jsonResp({
        ok: true,
        message: insertedMsg ? { ...insertedMsg, audio_signed_url: audioSignedUrl, image_signed_url: imageSignedUrl } : null
      });
    }
    if (action === "support_status") {
      const { error } = await sb.from("support_tickets").update({
        status: String(body.status || "resolved")
      }).eq("id", body.ticketId);
      if (error) return jsonResp({
        ok: false,
        error: error.message
      }, 400);
      return jsonResp({
        ok: true
      });
    }
    if (action === "support_delete") {
      const tid = String(body.ticketId || "");
      const { data: mediaMsgs } = await sb.from("support_messages").select("audio_storage_path, image_storage_path").eq("ticket_id", tid);
      const aPaths = (mediaMsgs || []).map((m)=>m.audio_storage_path).filter(Boolean);
      const iPaths = (mediaMsgs || []).map((m)=>m.image_storage_path).filter(Boolean);
      if (aPaths.length) await sb.storage.from("support-audio").remove(aPaths);
      if (iPaths.length) await sb.storage.from("support-images").remove(iPaths);
      await sb.from("support_typing_states").delete().eq("ticket_id", tid);
      await sb.from("support_messages").delete().eq("ticket_id", tid);
      const { error } = await sb.from("support_tickets").delete().eq("id", tid);
      if (error) return jsonResp({
        ok: false,
        error: error.message
      }, 400);
      await logAudit(sb, me, "الدعم الفني", "حذف تذكرة دعم", tid);
      return jsonResp({
        ok: true
      });
    }
    if (action === "restaurant_notify") {
      const title = String(body.title_ar || "").trim();
      const msg = String(body.body_ar || "").trim();
      const targetId = body.restaurantId ? String(body.restaurantId) : null;
      if (!title || !msg) return jsonResp({
        ok: false,
        error: "MISSING_NOTIFICATION_TEXT"
      }, 400);
      let ids = [];
      if (targetId) ids = [
        targetId
      ];
      else {
        const { data } = await sb.from("restaurants").select("id");
        ids = (data || []).map((r)=>r.id);
      }
      if (ids.length) {
        const { error } = await sb.from("restaurant_notifications").insert(ids.map((rid)=>({
            restaurant_id: rid,
            notification_type: "ADMIN_BROADCAST",
            title_ar: title,
            body_ar: msg
          })));
        if (error) return jsonResp({
          ok: false,
          error: error.message
        }, 400);
      }
      await logAudit(sb, me, "الإشعارات", `إرسال إشعار لـ ${ids.length} شريك`, title);
      return jsonResp({
        ok: true,
        count: ids.length
      });
    }
    if (action === "driver_notify") {
      const title = String(body.title_ar || "").trim();
      const msg = String(body.body_ar || "").trim();
      const targetId = body.driverId ? String(body.driverId) : null;
      if (!title || !msg) return jsonResp({
        ok: false,
        error: "MISSING_NOTIFICATION_TEXT"
      }, 400);
      let ids = [];
      if (targetId) ids = [
        targetId
      ];
      else {
        const { data } = await sb.from("drivers").select("id");
        ids = (data || []).map((d)=>d.id);
      }
      if (ids.length) {
        const { error } = await sb.from("driver_notifications").insert(ids.map((did)=>({
            driver_id: did,
            type: "admin",
            title,
            body: msg
          })));
        if (error) return jsonResp({
          ok: false,
          error: error.message
        }, 400);
      }
      await logAudit(sb, me, "الإشعارات", `إرسال إشعار لـ ${ids.length} مندوب`, title);
      return jsonResp({
        ok: true,
        count: ids.length
      });
    }
    if (action === "notification_delete") {
      const { error } = await sb.from("restaurant_notifications").delete().eq("id", body.notificationId);
      if (error) return jsonResp({
        ok: false,
        error: error.message
      }, 400);
      return jsonResp({
        ok: true
      });
    }
    // --- OWNER-ONLY AUTH USERS MANAGEMENT (Confirm Email / Change Type / Ban / Delete Account) ---
    if (action === "auth_user_confirm") {
      if (!me.isOwner) return jsonResp({
        ok: false,
        error: "OWNER_ONLY"
      }, 403);
      const userId = String(body.userId || "");
      const { error } = await sb.auth.admin.updateUserById(userId, {
        email_confirm: true
      });
      if (error) return jsonResp({
        ok: false,
        error: error.message
      }, 400);
      await logAudit(sb, me, "حسابات التطبيقات", "تأكيد بريد مستخدم يدوياً", userId);
      return jsonResp({
        ok: true
      });
    }
    if (action === "auth_user_role") {
      if (!me.isOwner) return jsonResp({
        ok: false,
        error: "OWNER_ONLY"
      }, 403);
      const userId = String(body.userId || "");
      const accountType = String(body.account_type || "");
      if (![
        "DRIVER",
        "RESTAURANT",
        "ADMIN"
      ].includes(accountType)) return jsonResp({
        ok: false,
        error: "INVALID_TYPE"
      }, 400);
      const { error } = await sb.from("profiles").update({
        account_type: accountType
      }).eq("id", userId);
      if (error) return jsonResp({
        ok: false,
        error: error.message
      }, 400);
      await logAudit(sb, me, "حسابات التطبيقات", `تغيير نوع حساب (${accountType})`, userId);
      return jsonResp({
        ok: true
      });
    }
    if (action === "auth_user_ban") {
      if (!me.isOwner) return jsonResp({
        ok: false,
        error: "OWNER_ONLY"
      }, 403);
      const userId = String(body.userId || "");
      const ban = Boolean(body.ban);
      const reasonAr = String(body.reason || body.note || "").trim();
      const banRes = await revokeAndBanAuthUser(sb, userId, ban, reasonAr);
      if (!banRes.ok) return jsonResp({
        ok: false,
        error: banRes.error
      }, 400);
      await logAudit(sb, me, "حسابات التطبيقات", ban ? "حظر حساب مستخدم وسحب جلساته فوراً" : "فك حظر حساب", userId, reasonAr);
      return jsonResp({
        ok: true,
        is_banned: ban
      });
    }
    if (action === "auth_user_delete") {
      if (!me.isOwner) return jsonResp({
        ok: false,
        error: "OWNER_ONLY"
      }, 403);
      const userId = String(body.userId || "");
      if (!userId) return jsonResp({ ok: false, error: "MISSING_USER_ID" }, 400);
      // حذف جميع المرفقات والملفات الخاصة بالمندوب والمطعم والمحادثات قبل حذف السجلات
      const { data: dDocs } = await sb.from("driver_documents").select("storage_path").eq("driver_id", userId);
      if (dDocs?.length) await sb.storage.from("driver-documents").remove(dDocs.map((d)=>d.storage_path).filter(Boolean));
      const { data: drvRow } = await sb.from("drivers").select("profile_image").eq("id", userId).maybeSingle();
      if (drvRow?.profile_image && !String(drvRow.profile_image).startsWith("https://")) {
        await sb.storage.from("driver-avatars").remove([drvRow.profile_image]);
      }
      const { data: dTix } = await sb.from("support_tickets").select("id").eq("driver_id", userId);
      const { data: ownedRests } = await sb.from("restaurants").select("id, logo_storage_path").eq("owner_user_id", userId);
      const restIds = (ownedRests || []).map((r)=>r.id);
      let rTix = [];
      if (restIds.length) {
        const { data: foundRTix } = await sb.from("support_tickets").select("id").in("restaurant_id", restIds);
        rTix = foundRTix || [];
        const { data: rDocs } = await sb.from("restaurant_documents").select("secure_storage_path").in("restaurant_id", restIds);
        const rPaths = [...(rDocs || []).map((d)=>d.secure_storage_path), ...(ownedRests || []).map((r)=>r.logo_storage_path)].filter(Boolean);
        if (rPaths.length) {
          await sb.storage.from("restaurant-documents").remove(rPaths);
          await sb.storage.from("restaurant-storefronts").remove(rPaths);
        }
        const { data: rOrders } = await sb.from("delivery_orders").select("id, receipt_storage_path, pickup_proof_photo_path, delivery_proof_photo_path").in("restaurant_id", restIds);
        const recPaths = (rOrders || []).map((o)=>o.receipt_storage_path).filter(Boolean);
        const prfPaths = (rOrders || []).flatMap((o)=>[o.pickup_proof_photo_path, o.delivery_proof_photo_path]).filter(Boolean);
        if (recPaths.length) await sb.storage.from("order-receipts").remove(recPaths);
        if (prfPaths.length) await sb.storage.from("delivery-proofs").remove(prfPaths);
      }
      const allTixIds = [...(dTix || []), ...rTix].map((t)=>t.id);
      if (allTixIds.length) {
        const { data: mRows } = await sb.from("support_messages").select("audio_storage_path, image_storage_path").in("ticket_id", allTixIds);
        const aPaths = (mRows || []).map((m)=>m.audio_storage_path).filter(Boolean);
        const iPaths = (mRows || []).map((m)=>m.image_storage_path).filter(Boolean);
        if (aPaths.length) await sb.storage.from("support-audio").remove(aPaths);
        if (iPaths.length) await sb.storage.from("support-images").remove(iPaths);
      }

      const { error: purgeErr } = await sb.rpc("rpc_admin_purge_user_data", { p_user_id: userId });
      if (purgeErr) {
        await sb.from("delivery_orders").update({ assigned_driver_id: null }).eq("assigned_driver_id", userId);
        await sb.from("delivery_orders").update({ cancelled_by_driver_id: null }).eq("cancelled_by_driver_id", userId);
        await sb.from("restaurant_courier_fee_ledger").update({ driver_id: null }).eq("driver_id", userId);
        if (allTixIds.length) {
          await sb.from("support_typing_states").delete().in("ticket_id", allTixIds);
          await sb.from("support_messages").delete().in("ticket_id", allTixIds);
          await sb.from("support_tickets").delete().in("id", allTixIds);
        }
        await sb.from("order_return_requests").delete().eq("driver_id", userId);
        await sb.from("driver_change_requests").delete().eq("driver_id", userId);
        await sb.from("driver_order_events").delete().eq("driver_id", userId);
        await sb.from("driver_financial_ledger").delete().eq("driver_id", userId);
        await sb.from("driver_weekly_settlements").delete().eq("driver_id", userId);
        await sb.from("driver_documents").delete().eq("driver_id", userId);
        await sb.from("driver_locations").delete().eq("driver_id", userId);
        await sb.from("driver_registration_requests").delete().eq("driver_id", userId);
        await sb.from("driver_profiles").delete().eq("id", userId);
        await sb.from("drivers").delete().eq("id", userId);
        for (const r of ownedRests || []){
          const { data: ro } = await sb.from("delivery_orders").select("id").eq("restaurant_id", r.id);
          for (const o of ro || []){
            await purgeOrderSafe(sb, o.id);
          }
          await sb.from("restaurant_courier_fee_ledger").delete().eq("restaurant_id", r.id);
          await sb.from("restaurant_documents").delete().eq("restaurant_id", r.id);
          await sb.from("restaurant_notifications").delete().eq("restaurant_id", r.id);
          await sb.from("registration_requests").delete().eq("restaurant_id", r.id);
          await sb.from("restaurant_financial_ledger").delete().eq("restaurant_id", r.id);
          await sb.from("weekly_settlements").delete().eq("restaurant_id", r.id);
          await sb.from("restaurant_branches").delete().eq("restaurant_id", r.id);
          await sb.from("restaurants").delete().eq("id", r.id);
        }
        await sb.from("order_status_history").update({ changed_by: null }).eq("changed_by", userId);
        await sb.from("registration_admin_internal_notes").update({ author_admin_id: null }).eq("author_admin_id", userId);
        await sb.from("support_messages").delete().eq("sender_id", userId);
        await sb.from("device_push_tokens").delete().eq("user_id", userId);
        await sb.from("notification_preferences").delete().eq("user_id", userId);
        await sb.from("profiles").delete().eq("id", userId);
      }
      const { error } = await sb.auth.admin.deleteUser(userId);
      if (error && !String(error.message || "").toLowerCase().includes("not found")) {
        return jsonResp({
          ok: false,
          error: error.message
        }, 400);
      }
      await logAudit(sb, me, "حسابات التطبيقات", "حذف حساب مستخدم بالكامل من النظام", userId);
      return jsonResp({
        ok: true
      });
    }
    // --- OWNER-ONLY ADMINS & CLEANUP ---
    if (action === "admin_add") {
      if (!me.isOwner) return jsonResp({
        ok: false,
        error: "OWNER_ONLY"
      }, 403);
      const email = String(body.email || "").trim().toLowerCase();
      if (!email || !email.includes("@")) return jsonResp({
        ok: false,
        error: "INVALID_EMAIL"
      }, 400);
      const { error } = await sb.from("platform_admins").upsert({
        email,
        display_name: String(body.display_name || email.split("@")[0]).trim(),
        role_label: String(body.role_label || "مشرف تشغيل").trim(),
        permissions: Array.isArray(body.permissions) ? body.permissions : [
          "overview",
          "map",
          "couriers",
          "partners"
        ],
        is_active: true,
        added_by: me.email
      }, {
        onConflict: "email"
      });
      if (error) return jsonResp({
        ok: false,
        error: error.message
      }, 400);
      await logAudit(sb, me, "المشرفين", "إضافة مشرف جديد بحساب Google", email);
      return jsonResp({
        ok: true
      });
    }
    if (action === "admin_toggle") {
      if (!me.isOwner) return jsonResp({
        ok: false,
        error: "OWNER_ONLY"
      }, 403);
      const { error } = await sb.from("platform_admins").update({
        is_active: Boolean(body.is_active)
      }).eq("id", body.adminId);
      if (error) return jsonResp({
        ok: false,
        error: error.message
      }, 400);
      return jsonResp({
        ok: true
      });
    }
    if (action === "admin_delete") {
      if (!me.isOwner) return jsonResp({
        ok: false,
        error: "OWNER_ONLY"
      }, 403);
      const { error } = await sb.from("platform_admins").delete().eq("id", body.adminId);
      if (error) return jsonResp({
        ok: false,
        error: error.message
      }, 400);
      await logAudit(sb, me, "المشرفين", "حذف مشرف", String(body.adminId));
      return jsonResp({
        ok: true
      });
    }
    if (action === "audit_clear") {
      if (!me.isOwner) return jsonResp({
        ok: false,
        error: "OWNER_ONLY"
      }, 403);
      await sb.from("admin_audit_logs").delete().neq("id", "00000000-0000-0000-0000-000000000000");
      return jsonResp({
        ok: true
      });
    }
    if (action === "bulk_cleanup") {
      if (!me.isOwner) return jsonResp({
        ok: false,
        error: "OWNER_ONLY"
      }, 403);
      const scope = String(body.scope || "");
      if (scope === "rejected_web_apps") {
        await sb.from("web_applications").delete().eq("status", "REJECTED");
      } else if (scope === "all_web_apps") {
        await sb.from("web_applications").delete().neq("id", "00000000-0000-0000-0000-000000000000");
      } else if (scope === "closed_tickets") {
        const { data: closed } = await sb.from("support_tickets").select("id").in("status", [
          "resolved",
          "closed"
        ]);
        if (closed?.length) {
          const ids = closed.map((t)=>t.id);
          await sb.from("support_messages").delete().in("ticket_id", ids);
          await sb.from("support_tickets").delete().in("id", ids);
        }
      } else if (scope === "all_zones") {
        await sb.from("operating_zones").delete().neq("id", "00000000-0000-0000-0000-000000000000");
      } else if (scope === "expired_delivery_proofs") {
        const res = await runDeliveryProofsCleanup(sb, 3, "admin_manual", me);
        return jsonResp(res);
      }
      await logAudit(sb, me, "النظام", "تنظيف بيانات جماعي", scope);
      return jsonResp({
        ok: true
      });
    }
    return jsonResp({
      ok: false,
      error: "UNKNOWN_ACTION"
    }, 400);
  } catch (err) {
    return jsonResp({
      ok: false,
      error: String(err instanceof Error ? err.message : err)
    }, 500);
  }
});
