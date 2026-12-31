const https = require("https");
const zlib = require("zlib");

function parseCookies(cookieHeader) {
  if (!cookieHeader || typeof cookieHeader !== "string") return {};
  return cookieHeader.split(";").reduce((acc, part) => {
    const [key, ...rest] = part.split("=");
    if (!key) return acc;
    acc[key.trim()] = rest.join("=").trim();
    return acc;
  }, {});
}

function formatNinWithDashes(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (digits.length === 10) {
    return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6, 9)}-${digits.slice(9)}`;
  }
  return String(raw || "").trim();
}

function makeHttpsRequest(url, options) {
  return new Promise((resolve, reject) => {
    const urlObj = new URL(url);
    const reqOptions = {
      method: options.method || "GET",
      hostname: urlObj.hostname,
      path: urlObj.pathname + urlObj.search,
      headers: options.headers || {},
      rejectUnauthorized: false,
    };

    const req = https.request(reqOptions, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const buffer = Buffer.concat(chunks);
        const encoding = res.headers["content-encoding"];
        if (encoding === "gzip") {
          zlib.gunzip(buffer, (err, decoded) => (err ? reject(err) : resolve({ status: res.statusCode, headers: res.headers, body: decoded })));
        } else if (encoding === "deflate") {
          zlib.inflate(buffer, (err, decoded) => (err ? reject(err) : resolve({ status: res.statusCode, headers: res.headers, body: decoded })));
        } else if (encoding === "br") {
          zlib.brotliDecompress(buffer, (err, decoded) => (err ? reject(err) : resolve({ status: res.statusCode, headers: res.headers, body: decoded })));
        } else {
          resolve({ status: res.statusCode, headers: res.headers, body: buffer });
        }
      });
    });

    req.on("error", reject);
    if (options.timeout) {
      req.setTimeout(options.timeout, () => req.destroy(new Error(`Request timed out after ${options.timeout}ms`)));
    }
    req.end();
  });
}

module.exports = async function handler(req, res) {
  if (typeof res.status !== "function") {
    res.status = function (s) { this.statusCode = s; return this; };
  }
  if (typeof res.json !== "function") {
    res.json = function (d) {
      this.setHeader("Content-Type", "application/json");
      this.end(JSON.stringify(d));
      return this;
    };
  }

  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, captcha-code, Captcha-Code, x-captcha-session");

  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });

  const urlObj = new URL(req.url || "", "http://localhost");
  const rawNin = (req.query && req.query.nin) || urlObj.searchParams.get("nin") || "";
  const formattedNin = formatNinWithDashes(rawNin);

  if (!formattedNin || formattedNin.replace(/\D/g, "").length !== 10) {
    return res.status(400).json({ error: "Valid 10-digit NIN is required (e.g. 104-116-763-9)." });
  }

  const captchaCode = req.headers["captcha-code"] || req.headers["Captcha-Code"];
  if (!captchaCode) {
    return res.status(400).json({ error: "Captcha-Code header is required" });
  }

  const cookies = parseCookies(req.headers.cookie);
  const headerSession = req.headers["x-captcha-session"];
  const sessionCookie = headerSession || cookies["captcha-session"] || "";

  const targetUrl = `https://api-citizenportal.donidcr.gov.np/api/v1/ninStatus/searchByNIN/${encodeURIComponent(formattedNin)}`;

  try {
    const requestHeaders = {
      "Host": "api-citizenportal.donidcr.gov.np",
      "Accept": "application/json, text/plain, */*",
      "Accept-Language": "en-US,en;q=0.9",
      "Accept-Encoding": "gzip, deflate, br",
      "Captcha-Code": String(captchaCode).trim(),
      "Origin": "https://citizenportal.donidcr.gov.np",
      "Referer": "https://citizenportal.donidcr.gov.np/",
      "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36",
      "Sec-Ch-Ua": '"Not.A/Brand";v="24", "Chromium";v="158"',
      "Sec-Ch-Ua-Mobile": "?0",
      "Sec-Ch-Ua-Platform": '"macOS"',
      "Sec-Fetch-Site": "same-site",
      "Sec-Fetch-Mode": "cors",
      "Sec-Fetch-Dest": "empty",
      "Connection": "keep-alive",
    };

    if (sessionCookie) {
      try {
        const decoded = Buffer.from(sessionCookie, "base64").toString("utf8");
        requestHeaders.Cookie = decoded.includes("=") ? decoded : sessionCookie;
      } catch (_) {
        requestHeaders.Cookie = sessionCookie;
      }
    }

    const result = await makeHttpsRequest(targetUrl, {
      method: "GET",
      headers: requestHeaders,
      timeout: 30000,
    });

    const bodyText = result.body.toString("utf8");
    let responseBody = bodyText;
    try {
      responseBody = JSON.parse(bodyText);
    } catch (_) {
      // Keep raw text if JSON parse fails
    }

    res.status(result.status);
    res.setHeader("Content-Type", "application/json");
    return res.json(responseBody);
  } catch (error) {
    console.error("NIN status search error:", error);
    return res.status(500).json({ error: `NIN status search failed: ${error.message}` });
  }
};
