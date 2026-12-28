import { createServer } from "https";
import { parse } from "url";
import next from "next";
import fs from "fs";
import path from "path";
import { loadEnvConfig } from "@next/env";
import { errorDetails } from "./src/lib/utils/log-error";

const dev = process.env.NODE_ENV !== "production";
loadEnvConfig(process.cwd(), dev);

const bindHost = process.env.HOST || "0.0.0.0";
const publicHostname = process.env.APP_HOSTNAME || "dev.local";
const port = parseInt(process.env.PORT || "3000", 10);
const certFile = process.env.TLS_CERT_PATH || path.join(process.cwd(), "certificates", "localhost.pem");
const keyFile = process.env.TLS_KEY_PATH || path.join(process.cwd(), "certificates", "localhost-key.pem");
const missingEnv = [
  "NEXTAUTH_URL",
  "NEXTAUTH_SECRET",
  "SPOTIFY_CLIENT_ID",
  "SPOTIFY_CLIENT_SECRET",
  "PRIVACY_OPERATOR_NAME",
  "PRIVACY_CONTACT_EMAIL",
].filter((name) => !process.env[name]);
if (missingEnv.length > 0) {
  console.error(`Missing required environment variables: ${missingEnv.join(", ")}`);
  process.exit(1);
}

const app = next({ dev, hostname: publicHostname, port });
const handle = app.getRequestHandler();

app.prepare().then(async () => {
  let httpsOptions: { key: Buffer; cert: Buffer };

  try {
    httpsOptions = {
      key: fs.readFileSync(keyFile),
      cert: fs.readFileSync(certFile),
    };
  } catch (error) {
    console.error(`Failed to load the TLS certificate (${certFile}) or key (${keyFile}).`);
    console.error("Set TLS_CERT_PATH and TLS_KEY_PATH, or run `next dev --experimental-https` once to generate local ones.");
    console.error(errorDetails(error));
    process.exit(1);
  }

  const server = createServer(httpsOptions, async (req, res) => {
    try {
      const parsedUrl = parse(req.url ?? "/", true);
      await handle(req, res, parsedUrl);
    } catch (err) {
      console.error("Error occurred handling", req.url?.split("?")[0], errorDetails(err));
      res.statusCode = 500;
      res.end("Internal server error");
    }
  });

  const { initializeSocketIO } = await import("./src/lib/websocket/server.js");
  initializeSocketIO(server);

  server.listen(port, bindHost, () => {
    console.log(`> Listening on ${bindHost}:${port}`);
    console.log(`> Ready on https://${publicHostname}:${port}`);
    console.log(`> Socket.IO available at wss://${publicHostname}:${port}/api/socketio`);
  });
});
