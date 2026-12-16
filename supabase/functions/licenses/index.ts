import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const jsonResponse = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

function isOwner(pin: unknown): boolean {
  const expected = Deno.env.get("OWNER_PIN") || "";
  if (typeof pin !== "string" || !expected || pin.length > 128) return false;
  const actualBytes = new TextEncoder().encode(pin);
  const expectedBytes = new TextEncoder().encode(expected);
  if (actualBytes.length !== expectedBytes.length) return false;

  let difference = 0;
  for (let i = 0; i < actualBytes.length; i++) difference |= actualBytes[i] ^ expectedBytes[i];
  return difference === 0;
}

function validText(value: unknown, maxLength: number): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= maxLength;
}

function makeLicenseCode(days: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const code = Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("");
  return `GRP-${days}D-${code}`;
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") return jsonResponse({ error: "Metode tidak diizinkan." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ error: "Konfigurasi server lisensi belum lengkap." }, 500);
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Permintaan tidak valid." }, 400);
  }

  const db = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  try {
    switch (body.action) {
      case "claim": {
        const code = typeof body.license_code === "string" ? body.license_code.trim().toUpperCase() : "";
        const deviceId = body.device_id;
        if (!/^GRP-\d+D-(?:[A-Z2-9]{6}|[A-Z2-9]{8})$/.test(code) || !validText(deviceId, 100)) {
          return jsonResponse({ error: "Kode lisensi atau identitas perangkat tidak valid." }, 400);
        }

        const { data, error } = await db.rpc("claim_grosir_license", {
          p_license_code: code,
          p_device_id: deviceId.trim(),
        });
        if (error) throw error;

        const license = Array.isArray(data) ? data[0] : data;
        if (!license) {
          const { data: existing, error: lookupError } = await db
            .from("grosir_licenses")
            .select("status, claimed_device_id, expires_at")
            .eq("license_code", code)
            .maybeSingle();
          if (lookupError) throw lookupError;
          if (!existing) return jsonResponse({ error: "Kode lisensi tidak ditemukan." }, 404);
          if (existing.status === "revoked") return jsonResponse({ error: "Lisensi telah dicabut oleh Owner." }, 403);
          if (new Date(existing.expires_at).getTime() <= Date.now()) {
            return jsonResponse({ error: "Masa berlaku lisensi telah habis." }, 403);
          }
          return jsonResponse({ error: "Link sudah diklaim pada perangkat lain." }, 409);
        }

        return jsonResponse({
          license: {
            member_name: license.member_name,
            store_id: license.store_id,
            plan_days: license.plan_days,
            expires_at: license.expires_at,
            license_code: license.license_code,
            claimed_device_id: license.claimed_device_id,
          },
        });
      }

      case "verify": {
        const code = typeof body.license_code === "string" ? body.license_code.trim().toUpperCase() : "";
        const deviceId = body.device_id;
        if (!validText(code, 40) || !validText(deviceId, 100)) {
          return jsonResponse({ error: "Lisensi atau perangkat tidak valid." }, 400);
        }
        const { data, error } = await db
          .from("grosir_licenses")
          .select("member_name, store_id, plan_days, expires_at, status, claimed_device_id")
          .eq("license_code", code)
          .maybeSingle();
        if (error) throw error;
        if (
          !data ||
          data.status !== "claimed" ||
          data.claimed_device_id !== deviceId ||
          new Date(data.expires_at).getTime() <= Date.now()
        ) {
          return jsonResponse({ valid: false }, 403);
        }
        return jsonResponse({
          valid: true,
          license: {
            member_name: data.member_name,
            store_id: data.store_id,
            plan_days: data.plan_days,
            expires_at: data.expires_at,
            license_code: code,
            claimed_device_id: data.claimed_device_id,
          },
        });
      }

      case "list":
      case "create":
      case "reset":
      case "revoke": {
        if (!isOwner(body.owner_pin)) return jsonResponse({ error: "PIN Owner server salah." }, 401);

        if (body.action === "list") {
          const { data, error } = await db
            .from("grosir_licenses")
            .select("*")
            .order("created_at", { ascending: false })
            .limit(100);
          if (error) throw error;
          return jsonResponse({ licenses: data || [] });
        }

        if (body.action === "create") {
          const memberName = body.member_name;
          const storeId = body.store_id;
          const days = Number(body.days);
          if (!validText(memberName, 100) || !validText(storeId, 100) || ![7, 30, 90, 180, 365].includes(days)) {
            return jsonResponse({ error: "Data member atau durasi lisensi tidak valid." }, 400);
          }
          for (let attempt = 0; attempt < 3; attempt++) {
            const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
            const record = {
              id: `LIC-${crypto.randomUUID()}`,
              license_code: makeLicenseCode(days),
              member_name: memberName.trim(),
              store_id: storeId.trim(),
              plan_days: days,
              expires_at: expiresAt,
              status: "active",
            };
            const { data, error } = await db.from("grosir_licenses").insert(record).select("*").single();
            if (!error) return jsonResponse({ license: data });
            if (error.code !== "23505" || attempt === 2) throw error;
          }
          return jsonResponse({ error: "Gagal membuat lisensi baru." }, 500);
        }

        if (!validText(body.license_code, 40)) {
          return jsonResponse({ error: "Kode lisensi tidak valid." }, 400);
        }
        const code = body.license_code.trim().toUpperCase();
        const update = body.action === "reset"
          ? { status: "active", claimed_device_id: null, claimed_at: null }
          : { status: "revoked" };
        const { data, error } = await db
          .from("grosir_licenses")
          .update(update)
          .eq("license_code", code)
          .select("license_code")
          .maybeSingle();
        if (error) throw error;
        if (!data) return jsonResponse({ error: "Lisensi tidak ditemukan." }, 404);
        return jsonResponse({ ok: true });
      }

      default:
        return jsonResponse({ error: "Aksi tidak dikenal." }, 400);
    }
  } catch (error) {
    console.error("License function error:", error);
    return jsonResponse({ error: "Permintaan lisensi gagal diproses." }, 500);
  }
});
