const https = require("https");
const zlib = require("zlib");
const mongoose = require("mongoose");
const connectToDatabase = require("../lib/db");
const requestNumberHandler = require("../lib/search-by-request-number");

function makeHttpsRequest(url, headers) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const request = https.request({
      method: "GET",
      hostname: target.hostname,
      path: target.pathname + target.search,
      headers,
      rejectUnauthorized: false,
    }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => {
        const body = Buffer.concat(chunks);
        const encoding = response.headers["content-encoding"];
        const finish = (error, decoded) => {
          if (error) {
            reject(error);
            return;
          }
          resolve({ status: response.statusCode || 502, body: decoded });
        };
        if (encoding === "gzip") zlib.gunzip(body, finish);
        else if (encoding === "deflate") zlib.inflate(body, finish);
        else if (encoding === "br") zlib.brotliDecompress(body, finish);
        else resolve({ status: response.statusCode || 502, body });
      });
    });
    request.on("error", reject);
    request.setTimeout(45000, () => {
      const err = new Error("Request timed out");
      err.isTimeout = true;
      request.destroy(err);
    });
    request.end();
  });
}

async function getSharedCaptcha() {
  await connectToDatabase();
  const Captcha = mongoose.models.SharedCaptcha || mongoose.model(
    "SharedCaptcha",
    new mongoose.Schema({
      key: { type: String, required: true, unique: true, default: "shared_captcha" },
      code: { type: String, default: "", trim: true },
      session: { type: String, default: "" },
      savedAt: { type: Date, default: Date.now },
    }, { timestamps: true })
  );
  return Captcha.findOne({ key: "shared_captcha" }).lean();
}

function getNinParam(req, url) {
  return req.query?.nin || url.searchParams.get("nin") || "";
}

function decodeCaptchaSession(session) {
  if (!session) return "";
  try {
    const decoded = Buffer.from(session, "base64").toString("utf8");
    return decoded.includes("=") ? decoded : session;
  } catch (_) {
    return session;
  }
}

function getCaptchaSessionCookie(req) {
  const cookieHeader = String(req.headers.cookie || "");
  for (const part of cookieHeader.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== "captcha-session") continue;
    return part.slice(separator + 1).trim();
  }
  return "";
}

async function ninStatusHandler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Captcha-Code, x-captcha-session");
  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });

  const url = new URL(req.url || "", "http://localhost");
  const rawNin = String(getNinParam(req, url));
  const digits = rawNin.replace(/\D/g, "");
  if (digits.length !== 10) {
    return res.status(400).json({ error: "Valid 10-digit NIN is required (e.g. 104-116-763-9)." });
  }
  const formattedNin = `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6, 9)}-${digits.slice(9)}`;

  let captchaCode = String(req.headers["captcha-code"] || "").trim();
  let session = String(req.headers["x-captcha-session"] || getCaptchaSessionCookie(req));
  if (!captchaCode) {
    try {
      const savedCaptcha = await getSharedCaptcha();
      captchaCode = String(savedCaptcha?.code || "").trim();
      session ||= String(savedCaptcha?.session || "");
    } catch (error) {
      console.error("Could not read the shared captcha for NIN status:", error);
      return res.status(503).json({ error: "Could not read the shared captcha store." });
    }
  }
  if (!captchaCode) return res.status(400).json({ error: "Captcha-Code is required." });

  const headers = {
    Host: "api-citizenportal.donidcr.gov.np",
    Accept: "application/json, text/plain, */*",
    "Accept-Language": "en-US,en;q=0.9",
    "Accept-Encoding": "gzip, deflate, br",
    "Captcha-Code": captchaCode,
    Origin: "https://citizenportal.donidcr.gov.np",
    Referer: "https://citizenportal.donidcr.gov.np/",
    "Sec-Ch-Ua": "\"Not.A/Brand\";v=\"24\", \"Chromium\";v=\"158\"",
    "Sec-Ch-Ua-Mobile": "?0",
    "Sec-Ch-Ua-Platform": "\"macOS\"",
    "Sec-Fetch-Site": "same-site",
    "Sec-Fetch-Mode": "cors",
    "Sec-Fetch-Dest": "empty",
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36",
    Connection: "keep-alive",
  }

  if (session) headers.Cookie = decodeCaptchaSession(session);

  try {
    const upstream = await makeHttpsRequest(
      `https://api-citizenportal.donidcr.gov.np/api/v1/ninStatus/searchByNIN/${encodeURIComponent(formattedNin)}`,
      headers
    );
    const text = upstream.body.toString("utf8");
    let responseBody;
    try {
      responseBody = JSON.parse(text);
    } catch (_) {
      responseBody = { message: text };
    }
    return res.status(upstream.status).json(responseBody);
  } catch (error) {
    console.error("NIN status search failed:", error);
    const statusCode = error?.isTimeout ? 504 : 502;
    return res.status(statusCode).json({ error: `NIN status search failed: ${error.message}` });
  }
}

module.exports = async function handler(req, res) {
  const url = new URL(req.url || "", "http://localhost");
  if (req.query?.route === "request-number" || url.pathname.includes("/api/search-by-request-number")) {
    return requestNumberHandler(req, res);
  }
  return ninStatusHandler(req, res);
};
