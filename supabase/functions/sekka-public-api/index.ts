import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-client-info",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8"
};
function jsonResp(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: CORS_HEADERS
  });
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
function decodeBase64ToBytes(dataUrlOrB64) {
  try {
    let mime = "image/jpeg";
    let b64 = dataUrlOrB64;
    const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrlOrB64);
    if (match) {
      mime = match[1].toLowerCase();
      b64 = match[2];
    }
    const allowed = new Set([
      "image/jpeg",
      "image/jpg",
      "image/png",
      "image/webp",
      "application/pdf"
    ]);
    if (!allowed.has(mime)) return null;
    const bin = atob(b64);
    if (bin.length === 0 || bin.length > 5 * 1024 * 1024) return null;
    const bytes = new Uint8Array(bin.length);
    for(let i = 0; i < bin.length; i++)bytes[i] = bin.charCodeAt(i);
    return {
      bytes,
      mime
    };
  } catch (_) {
    return null;
  }
}
Deno.serve(async (req)=>{
  if (req.method === "OPTIONS") {
    return new Response("ok", {
      headers: CORS_HEADERS
    });
  }
  try {
    const sb = getAdminClient();
    const body = req.method === "POST" ? await req.json().catch(()=>({})) : {};
    const action = String(body.action || "public_config");
    if (action === "public_config") {
      const [controlsRes, citiesRes, zonesRes, activeRestRes, activeDrvRes] = await Promise.all([
        sb.from("app_controls").select("*").eq("id", 1).maybeSingle(),
        sb.from("operating_cities").select("id, name_ar, governorate_ar, center_lat, center_lng, default_zoom, is_active, restaurants_enabled, delivery_enabled, sort_order").eq("is_active", true).order("sort_order"),
        sb.from("operating_zones").select("id, name_ar, city_ar, city_id, polygon, area_km2, color, notes_ar, is_active, restaurants_enabled, delivery_enabled").eq("is_active", true).order("name_ar"),
        sb.from("restaurants").select("id", {
          count: "exact",
          head: true
        }).eq("is_active", true),
        sb.from("drivers").select("id", {
          count: "exact",
          head: true
        }).eq("account_status", "approved")
      ]);
      return jsonResp({
        ok: true,
        controls: controlsRes.data || null,
        cities: citiesRes.data || [],
        zones: zonesRes.data || [],
        metrics: {
          activePartners: activeRestRes.count || 0,
          verifiedDrivers: activeDrvRes.count || 0,
          activeZones: (zonesRes.data || []).length,
          activeCities: (citiesRes.data || []).length
        }
      });
    }
    if (action === "submit_application") {
      const applicantType = String(body.applicant_type || "");
      if (![
        "restaurant",
        "supermarket",
        "driver"
      ].includes(applicantType)) {
        return jsonResp({
          ok: false,
          error: "INVALID_APPLICANT_TYPE"
        }, 400);
      }
      // Respect live Owner open/close registration toggles
      const { data: ctrl } = await sb.from("app_controls").select("allow_driver_registration, allow_restaurant_registration").eq("id", 1).maybeSingle();
      if (applicantType === "driver" && ctrl?.allow_driver_registration === false) {
        return jsonResp({
          ok: false,
          error: "التسجيل للمناديب الجدد متوقف مؤقتاً من الإدارة"
        }, 403);
      }
      if (applicantType !== "driver" && ctrl?.allow_restaurant_registration === false) {
        return jsonResp({
          ok: false,
          error: "التسجيل للمطاعم والسوبر ماركت متوقف مؤقتاً من الإدارة"
        }, 403);
      }
      const fullName = String(body.full_name || "").trim();
      const phone = String(body.phone || "").trim();
      if (!fullName || !phone) {
        return jsonResp({
          ok: false,
          error: "الاسم ورقم الهاتف مطلوبان"
        }, 400);
      }
      const appId = crypto.randomUUID();
      const uploadedDocs = {};
      const files = body.files && typeof body.files === "object" ? body.files : {};
      for (const [key, raw] of Object.entries(files)){
        if (typeof raw !== "string" || !raw) continue;
        const decoded = decodeBase64ToBytes(raw);
        if (!decoded) continue;
        const ext = decoded.mime === "application/pdf" ? "pdf" : decoded.mime.split("/")[1] === "png" ? "png" : decoded.mime.split("/")[1] === "webp" ? "webp" : "jpg";
        const safeKey = key.replace(/[^a-zA-Z0-9_-]/g, "");
        const storagePath = `${appId}/${safeKey}.${ext}`;
        const { error: upErr } = await sb.storage.from("web-application-docs").upload(storagePath, decoded.bytes, {
          contentType: decoded.mime,
          upsert: true
        });
        if (!upErr) uploadedDocs[safeKey] = storagePath;
      }
      const { error } = await sb.from("web_applications").insert({
        id: appId,
        applicant_type: applicantType,
        full_name: fullName,
        business_name: body.business_name ? String(body.business_name).trim() : null,
        phone,
        email: body.email ? String(body.email).trim().toLowerCase() : null,
        category_ar: body.category_ar ? String(body.category_ar).trim() : null,
        branch_name: body.branch_name ? String(body.branch_name).trim() : null,
        address_ar: body.address_ar ? String(body.address_ar).trim() : null,
        latitude: typeof body.latitude === "number" ? body.latitude : null,
        longitude: typeof body.longitude === "number" ? body.longitude : null,
        zone_id: body.zone_id && /^[0-9a-f-]{36}$/i.test(String(body.zone_id)) ? String(body.zone_id) : null,
        vehicle_type: body.vehicle_type ? String(body.vehicle_type).trim() : null,
        vehicle_model: body.vehicle_model ? String(body.vehicle_model).trim() : null,
        vehicle_plate: body.vehicle_plate ? String(body.vehicle_plate).trim() : null,
        documents: uploadedDocs,
        status: "PENDING_REVIEW"
      });
      if (error) return jsonResp({
        ok: false,
        error: error.message
      }, 400);
      return jsonResp({
        ok: true,
        id: appId,
        uploadedCount: Object.keys(uploadedDocs).length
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
