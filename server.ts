import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./db/schema.ts";
import { raffle, RaffleError } from "./db/raffle.ts";

// Load .env locally if present (Render injects env vars automatically)
if (fs.existsSync(".env")) {
  for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (match && !process.env[match[1]]) {
      process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, "");
    }
  }
}

const { Pool } = pg;
let pool: pg.Pool | null = null;
let initialized = false;

async function getDb() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new RaffleError(503, "DATABASE_URL is not configured.");
  }
  if (!pool) {
    pool = new Pool({ connectionString });
  }
  if (!initialized) {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS "raffle_draws" (
        "preview" boolean PRIMARY KEY,
        "winner" integer,
        CONSTRAINT "raffle_winner_range" CHECK ("winner" between 1 and 25)
      );
      CREATE TABLE IF NOT EXISTS "raffle_entries" (
        "reference" text PRIMARY KEY,
        "preview" boolean NOT NULL REFERENCES "raffle_draws"("preview"),
        "name" text NOT NULL,
        "handle" text NOT NULL,
        "slot" integer,
        "transfer" text,
        "cancelled" boolean DEFAULT false NOT NULL,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        CONSTRAINT "raffle_slot_range" CHECK ("slot" between 1 and 25),
        CONSTRAINT "raffle_approval_requires_transfer" CHECK (("slot" is null) = ("transfer" is null) and (not "cancelled" or "slot" is null))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS "raffle_unique_slot" ON "raffle_entries" ("preview","slot");
      CREATE UNIQUE INDEX IF NOT EXISTS "raffle_unique_transfer" ON "raffle_entries" ("preview","transfer");
      CREATE UNIQUE INDEX IF NOT EXISTS "raffle_one_active_entry" ON "raffle_entries" ("preview","handle") WHERE not "cancelled";
    `);
    initialized = true;
  }
  return drizzle({ client: pool, schema });
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, "dist");

const mimeTypes: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function sendJson(res: http.ServerResponse, data: object, status = 200) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

const str = (value: unknown) => typeof value === "string" ? value.trim() : "";
const entryReference = (value: unknown) => {
  const reference = str(value).toUpperCase();
  if (!/^NZ-[A-F0-9]{16}$/.test(reference)) throw new RaffleError(400, "Enter a valid entry reference.");
  return reference;
};

async function handleApi(req: http.IncomingMessage, res: http.ServerResponse, url: URL) {
  const preview = false;
  const hostPin = (process.env.HOST_PIN || "neetz2026").trim();
  const accepting = true;

  const access = () => {
    const headerPin = Array.isArray(req.headers["x-host-pin"]) ? req.headers["x-host-pin"][0] : req.headers["x-host-pin"];
    const providedPin = (headerPin || url.searchParams.get("pin") || "").trim();
    if (!providedPin) throw new RaffleError(401, "Enter your Host PIN to unlock controls.");
    if (providedPin !== hostPin) throw new RaffleError(403, "Incorrect Host PIN.");
  };

  try {
    const getService = async () => raffle(await getDb(), preview);

    if (req.method === "GET") {
      if (url.searchParams.has("host")) {
        access();
        const service = await getService();
        return sendJson(res, { entries: await service.hostEntries() });
      }
      const service = await getService();
      return sendJson(res, { ...await service.state(), preview, accepting });
    }

    if (req.method !== "POST") return sendJson(res, { error: "Method not allowed." }, 405);

    const contentType = (req.headers["content-type"] || "").split(";")[0].trim();
    if (contentType !== "application/json") return sendJson(res, { error: "Expected JSON." }, 415);

    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 2048) return sendJson(res, { error: "Request is too large." }, 413);
      chunks.push(chunk);
    }

    let body: Record<string, unknown>;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
    } catch {
      return sendJson(res, { error: "Invalid request." }, 400);
    }

    const service = await getService();

    if (body.action === "reserve") {
      if (!accepting) throw new RaffleError(409, "Entries are not open. Do not send a payment.");
      const name = str(body.name);
      const handle = str(body.handle).replace(/^@/, "").toLowerCase();
      if (!name || name.length > 80 || !/^[a-z0-9._-]{2,40}$/.test(handle)) {
        throw new RaffleError(400, "Enter a name and a valid Snapchat handle.");
      }
      return sendJson(res, { ...await service.reserve(name, handle), preview }, 201);
    }

    if (body.action === "lookup") {
      return sendJson(res, { ...await service.lookup(entryReference(body.reference)), preview });
    }

    access();
    switch (body.action) {
      case "approve": {
        const reference = entryReference(body.reference);
        const transfer = str(body.transfer).replace(/\s/g, "").toLowerCase();
        if (!/^[a-z0-9/_-]{4,128}$/i.test(transfer)) {
          throw new RaffleError(400, "Enter the verified reference from the bank transaction.");
        }
        return sendJson(res, await service.approve(reference, transfer));
      }
      case "cancel":
        return sendJson(res, await service.cancel(entryReference(body.reference)));
      case "spin":
        return sendJson(res, await service.spin());
      case "fill-preview":
        return sendJson(res, await service.fillPreview());
      case "reset-raffle":
        return sendJson(res, await service.resetRaffle());
      default:
        return sendJson(res, { error: "Unknown action." }, 400);
    }
  } catch (error) {
    if (error instanceof RaffleError) return sendJson(res, { error: error.message }, error.status);
    console.error("Raffle request failed:", error);
    return sendJson(res, { error: "The raffle is temporarily unavailable. Try again before sending payment." }, 503);
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

  if (url.pathname === "/health") {
    return sendJson(res, { ok: true });
  }

  if (url.pathname === "/api/raffle") {
    return handleApi(req, res, url);
  }

  const requestedPath = url.pathname === "/" ? "/index.html" : url.pathname;
  const safePath = path.normalize(requestedPath).replace(/^(\.\.[/\\])+/, "");
  let filePath = path.join(distDir, safePath);

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(distDir, "index.html");
  }

  const ext = path.extname(filePath);
  res.writeHead(200, {
    "Content-Type": mimeTypes[ext] || "application/octet-stream",
    "Cache-Control": ext === ".html" ? "no-store" : "public, max-age=300",
  });
  fs.createReadStream(filePath).pipe(res);
});

const port = Number(process.env.PORT) || 8888;
server.listen(port, "0.0.0.0", () => {
  console.log(`Neetz Raffle running on port ${port}`);
});

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    server.close(async () => {
      if (pool) await pool.end();
      process.exit(0);
    });
  });
}
