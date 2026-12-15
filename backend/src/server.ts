import express from "express";
import { env } from "./config/env.js";
import { healthRouter } from "./routes/health.routes.js";

const app = express();

app.use(express.json());
app.use("/api", healthRouter);

app.listen(env.port, () => {
  console.log(
    `[backend] Server running on http://localhost:${env.port} (${env.nodeEnv})`
  );
});
