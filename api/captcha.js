const https = require("https");
const zlib = require("zlib");
const mongoose = require("mongoose");
const connectToDatabase = require("../lib/db");

let SharedCaptchaModel = null;
function getSharedCaptchaModel() {
  if (SharedCaptchaModel) return SharedCaptchaModel;
  if (mongoose.models && mongoose.models.SharedCaptcha) {
    SharedCaptchaModel = mongoose.models.SharedCaptcha;
    return SharedCaptchaModel;
  }
  const schema = new mongoose.Schema({
    key: { type: String, required: true, unique: true, default: 'shared_captcha' },
    code: { type: String, default: '', trim: true },
    session: { type: String, default: '' },
    savedAt: { type: Date, default: Date.now },
  }, { timestamps: true });
  SharedCaptchaModel = mongoose.model('SharedCaptcha', schema);
  return SharedCaptchaModel;
}

async function handleCaptchaStore(req, res) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-rejected-captcha-code');
  if (req.method === 'OPTIONS') return res.status(200).end();

  try {
    await connectToDatabase();
    const SharedCaptcha = getSharedCaptchaModel();
    if (req.method === 'GET') {
      const doc = await SharedCaptcha.findOne({ key: 'shared_captcha' }).lean();
      if (!doc || !doc.code) return res.status(200).json({ code: '', session: '', savedAt: null });
      return res.status(200).json({
        code: doc.code,
        session: doc.session || '',
        savedAt: doc.savedAt ? new Date(doc.savedAt).toISOString() : null,
      });
    }
    if (req.method === 'POST') {
      const body = req.body || {};
      const code = String(body.code || '').trim();
      const session = String(body.session || '');
      const savedAt = body.savedAt ? new Date(body.savedAt) : new Date();
      if (!code) return res.status(400).json({ error: 'Captcha code is required.' });
      const updated = await SharedCaptcha.findOneAndUpdate(
        { key: 'shared_captcha' },
        { $set: { code, session, savedAt: Number.isNaN(savedAt.getTime()) ? new Date() : savedAt } },
        { new: true, upsert: true, lean: true }
      );
      return res.status(200).json({
        success: true,
        code: updated.code,
        session: updated.session || '',
        savedAt: updated.savedAt ? new Date(updated.savedAt).toISOString() : null,
      });
    }
    if (req.method === 'DELETE') {
      const rejectedCode = String(req.body?.code || req.headers['x-rejected-captcha-code'] || '').trim();
      const filter = rejectedCode
        ? { key: 'shared_captcha', code: rejectedCode }
        : { key: 'shared_captcha' };
      const result = await SharedCaptcha.deleteOne(filter);
      return res.status(200).json({ success: true, deleted: result.deletedCount > 0 });
    }
    return res.status(405).json({ error: `Method ${req.method} Not Allowed` });
  } catch (error) {
    return res.status(500).json({ error: 'Failed to access shared captcha store', details: error.message });
  }
}

function makeHttpsRequest(url, options, postData) {
  return new Promise((resolve, reject) => {
    const urlObj = new URL(url);
    const reqOptions = {
      method: options.method || "GET",
      hostname: urlObj.hostname,
      path: urlObj.pathname + urlObj.search,
      headers: options.headers || {},
      rejectUnauthorized: false
    };

    const req = https.request(reqOptions, (res) => {
      let chunks = [];
      res.on("data", (chunk) => {
        chunks.push(chunk);
      });

      res.on("end", () => {
        const buffer = Buffer.concat(chunks);
        const encoding = res.headers["content-encoding"];

        if (encoding === "gzip") {
          zlib.gunzip(buffer, (err, decoded) => {
            if (err) reject(err);
            else resolve({ status: res.statusCode, headers: res.headers, body: decoded });
          });
        } else if (encoding === "deflate") {
          zlib.inflate(buffer, (err, decoded) => {
            if (err) reject(err);
            else resolve({ status: res.statusCode, headers: res.headers, body: decoded });
          });
        } else if (encoding === "br") {
          zlib.brotliDecompress(buffer, (err, decoded) => {
            if (err) reject(err);
            else resolve({ status: res.statusCode, headers: res.headers, body: decoded });
          });
        } else {
          resolve({ status: res.statusCode, headers: res.headers, body: buffer });
        }
      });
    });

    req.on("error", (err) => {
      reject(err);
    });

    if (postData) {
      req.write(postData);
    }
    req.end();
  });
}

module.exports = async function handler(req, res) {
  const urlObj = new URL(req.url || '', 'http://localhost');
  if (
    urlObj.pathname.includes('captcha-store') ||
    (req.query && (req.query.store || req.query.action === 'store')) ||
    urlObj.searchParams.get('store') ||
    urlObj.searchParams.get('action') === 'store'
  ) {
    return handleCaptchaStore(req, res);
  }

  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  try {
    const result = await makeHttpsRequest("https://captcha-citizenportal.donidcr.gov.np/api/captcha", {
      method: "GET",
      headers: {
        "Sec-Ch-Ua-Platform": "\"macOS\"",
        "Accept-Language": "en-US,en;q=0.9",
        "Accept": "application/json, text/plain, */*",
        "Sec-Ch-Ua": "\"Not-A.Brand\";v=\"24\", \"Chromium\";v=\"146\"",
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36",
        "Sec-Ch-Ua-Mobile": "?0",
        "Origin": "https://citizenportal.donidcr.gov.np",
        "Sec-Fetch-Site": "same-site",
        "Sec-Fetch-Mode": "cors",
        "Sec-Fetch-Dest": "empty",
        "Referer": "https://citizenportal.donidcr.gov.np/",
        "Accept-Encoding": "gzip, deflate, br",
        "Connection": "keep-alive"
      }
    });

    const rawCookies = result.headers['set-cookie'];
    if (rawCookies && Array.isArray(rawCookies) && rawCookies.length) {
      const cookieValue = Buffer.from(rawCookies.join('; '), 'utf8').toString('base64');
      res.setHeader('Set-Cookie', `captcha-session=${cookieValue}; Path=/; HttpOnly; SameSite=Lax`);
    }

    res.status(result.status);
    res.setHeader("Content-Type", "application/json");
    return res.send(result.body);
  } catch (error) {
    console.error("Captcha fetch error:", error);
    return res.status(500).json({ error: `Failed to fetch captcha: ${error.message}` });
  }
};
