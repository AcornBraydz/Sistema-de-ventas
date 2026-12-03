import { defineRailway, github, project, service, volume } from "railway/iac";

const repository = "AcornBraydz/Sistema-de-ventas";
const build = { builder: "DOCKERFILE", dockerfilePath: "Dockerfile" } as const;
const deploy = {
  healthcheckPath: "/api/health",
  healthcheckTimeout: 180,
  restartPolicyType: "ON_FAILURE",
  sleepApplication: false,
} as const;

export default defineRailway((ctx) => {
  const data = volume("pos-central-data");
  const backend = service("backend", {
    source: github(repository, { branch: "main", rootDirectory: "backend" }),
    build,
    deploy: { ...deploy, numReplicas: 1 },
    volumeMounts: { "/app/data": data },
    env: {
      APP_MODE: "cloud_central",
      PORT: "4000",
      COOKIE_SECURE: "true",
      DATABASE_URL: "file:/app/data/pos.db",
      TZ: "America/Mexico_City",
      SUPABASE_URL: ctx.shared.SUPABASE_URL,
      SUPABASE_SERVICE_ROLE_KEY: ctx.shared.SUPABASE_SERVICE_ROLE_KEY,
      SYNC_API_SECRET: ctx.shared.SYNC_API_SECRET,
      POS_SETUP_TOKEN: ctx.shared.POS_SETUP_TOKEN,
    },
  });

  const frontend = service("frontend", {
    source: github(repository, { branch: "main", rootDirectory: "frontend" }),
    build,
    deploy,
    env: {
      BACKEND_URL: "http://backend.railway.internal:4000",
      HOSTNAME: "::",
      PORT: "3000",
    },
  });

  return project("comercio-esencial-pos", { resources: [backend, frontend, data] });
});
