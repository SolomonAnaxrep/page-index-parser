import cors from "cors";
import dotenv from "dotenv";
import express from "express";
import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { readFile, mkdir } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import multer from "multer";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverEnvPath = path.join(__dirname, "..", ".env");
dotenv.config({ path: serverEnvPath });

function mergeEmptyKeysFromDotenvFile(envPath: string) {
  if (!existsSync(envPath)) return;
  const parsed = dotenv.parse(readFileSync(envPath, "utf8"));
  for (const [key, value] of Object.entries(parsed)) {
    const cur = process.env[key];
    if (cur === undefined || cur === "") {
      process.env[key] = value;
    }
  }
}

const pageIndexRootFromEnv = process.env.PAGEINDEX_ROOT?.trim();
if (pageIndexRootFromEnv) {
  mergeEmptyKeysFromDotenvFile(path.resolve(pageIndexRootFromEnv, ".env"));
}

if (!process.env.OPENAI_API_KEY?.trim()) {
  console.warn(
    "OPENAI_API_KEY is not set (or empty) in the server environment. " +
      "Add it to server/.env or to PageIndex/.env — the latter is merged automatically when PAGEINDEX_ROOT is set.",
  );
}

const uploadsDir = path.join(__dirname, "..", "uploads");

await mkdir(uploadsDir, { recursive: true });

const app = express();
app.use(cors());
app.use(express.json());

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadsDir),
    filename: (_req, file, cb) => {
      const safe = file.originalname.replace(/[^\w.\-()+ ]/g, "_");
      const unique = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}-${safe}`;
      cb(null, unique);
    },
  }),
  limits: { fileSize: 100 * 1024 * 1024 },
});

type UploadedMeta = {
  id: string;
  originalName: string;
  storedName: string;
  absolutePath: string;
};

const uploads = new Map<string, UploadedMeta>();

function getPageIndexRoot(): string {
  const root = process.env.PAGEINDEX_ROOT?.trim();
  if (!root) {
    throw new Error(
      "PAGEINDEX_ROOT is not set. Clone https://github.com/VectifyAI/PageIndex and point PAGEINDEX_ROOT at that directory.",
    );
  }
  return path.resolve(root);
}

function getPythonBinary(): string {
  return process.env.PAGEINDEX_PYTHON?.trim() || "python3";
}

function isPdf(name: string): boolean {
  return name.toLowerCase().endsWith(".pdf");
}

function isMarkdown(name: string): boolean {
  const n = name.toLowerCase();
  return n.endsWith(".md") || n.endsWith(".markdown");
}

function runPageIndex(filePath: string, originalName: string): Promise<{ stdout: string; stderr: string }> {
  const pageIndexRoot = getPageIndexRoot();
  const script = path.join(pageIndexRoot, "run_pageindex.py");
  const python = getPythonBinary();

  const args: string[] = [script];
  if (isPdf(originalName)) {
    args.push("--pdf_path", filePath);
  } else if (isMarkdown(originalName)) {
    args.push("--md_path", filePath);
  } else {
    return Promise.reject(
      new Error(`Unsupported file type for PageIndex: ${originalName}. Use .pdf, .md, or .markdown.`),
    );
  }

  return new Promise((resolve, reject) => {
    execFile(
      python,
      args,
      {
        cwd: pageIndexRoot,
        env: process.env,
        maxBuffer: 50 * 1024 * 1024,
      },
      (err, stdout, stderr) => {
        if (err) {
          reject(
            new Error(
              [stderr || "", stdout || "", err.message].filter(Boolean).join("\n"),
            ),
          );
          return;
        }
        resolve({ stdout: stdout.toString(), stderr: stderr.toString() });
      },
    );
  });
}

async function readStructureJson(pageIndexRoot: string, uploadedFilePath: string): Promise<unknown> {
  const base = path.parse(uploadedFilePath).name;
  const resultPath = path.join(pageIndexRoot, "results", `${base}_structure.json`);
  const raw = await readFile(resultPath, "utf8");
  return JSON.parse(raw) as unknown;
}

app.post("/api/upload", upload.array("files"), (req, res) => {
  const files = req.files as Express.Multer.File[] | undefined;
  if (!files?.length) {
    res.status(400).json({ error: "No files uploaded." });
    return;
  }

  const created: { id: string; name: string }[] = [];
  for (const f of files) {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    uploads.set(id, {
      id,
      originalName: f.originalname,
      storedName: f.filename,
      absolutePath: f.path,
    });
    created.push({ id, name: f.originalname });
  }
  res.json({ files: created });
});

app.get("/api/files", (_req, res) => {
  res.json({
    files: [...uploads.values()].map((u) => ({ id: u.id, name: u.originalName })),
  });
});

app.post("/api/index", async (req, res) => {
  let pageIndexRoot: string;
  try {
    pageIndexRoot = getPageIndexRoot();
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
    return;
  }

  const ids: unknown = req.body?.ids;
  const targetIds = Array.isArray(ids) && ids.length ? (ids as string[]) : [...uploads.keys()];

  const results: {
    id: string;
    name: string;
    ok: boolean;
    tree?: unknown;
    log?: string;
    error?: string;
  }[] = [];

  for (const id of targetIds) {
    const meta = uploads.get(id);
    if (!meta) {
      results.push({ id, name: id, ok: false, error: "Unknown file id." });
      continue;
    }

    try {
      const { stdout, stderr } = await runPageIndex(meta.absolutePath, meta.originalName);
      const tree = await readStructureJson(pageIndexRoot, meta.absolutePath);
      results.push({
        id: meta.id,
        name: meta.originalName,
        ok: true,
        tree,
        log: [stderr, stdout].filter(Boolean).join("\n").trim() || undefined,
      });
    } catch (e) {
      results.push({
        id: meta.id,
        name: meta.originalName,
        ok: false,
        error: (e as Error).message,
      });
    }
  }

  res.json({ results });
});

const port = Number(process.env.PORT) || 3001;
const server = http.createServer(app);
server.listen(port, () => {
  console.log(`API listening on http://localhost:${port}`);
});
server.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code === "EADDRINUSE") {
    console.error(
      `Port ${port} is already in use. Stop the other process (e.g. fuser -k ${port}/tcp on Linux), ` +
        `or set PORT to a free value in server/.env and use the same value for Vite’s proxy (restart npm run dev).`,
    );
  } else {
    console.error(err);
  }
  process.exit(1);
});
