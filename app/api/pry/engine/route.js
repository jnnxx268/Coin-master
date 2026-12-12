import { timingSafeEqual, randomInt } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

export async function POST(request) {
  const suppliedSecret = request.headers.get("x-pry-engine-secret") || "";
  const engineSecret = process.env.COINMASTER_PRY_ENGINE_SECRET || "";
  const suppliedBuffer = Buffer.from(suppliedSecret);
  const expectedBuffer = Buffer.from(engineSecret);
  if (
    expectedBuffer.length === 0 ||
    suppliedBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(suppliedBuffer, expectedBuffer)
  ) {
    return Response.json({ error: "Engine authentication failed." }, { status: 401 });
  }

  const supabaseUrl =
    process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) {
    return Response.json(
      { error: "Server Supabase credentials are not configured." },
      { status: 503 },
    );
  }

  const randomMovement = (randomInt(0, 2_000_001) - 1_000_000) / 1_000_000;
  const serviceClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  try {
    const { data, error } = await serviceClient.rpc("tick_pry_price", {
      p_random: randomMovement,
    });
    if (error) throw error;
    return Response.json({ success: true, config: data });
  } catch (error) {
    console.error("PRY price engine tick failed:", error);
    return Response.json(
      { error: error?.message || "PRY price engine tick failed." },
      { status: 502 },
    );
  }
}
