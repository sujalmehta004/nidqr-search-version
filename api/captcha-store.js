const mongoose = require('mongoose');
const connectToDatabase = require('../lib/db');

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

module.exports = async (req, res) => {
  if (typeof res.status !== 'function') {
    res.status = function (statusCode) { this.statusCode = statusCode; return this; };
  }
  if (typeof res.json !== 'function') {
    res.json = function (data) {
      this.setHeader('Content-Type', 'application/json');
      this.end(JSON.stringify(data));
      return this;
    };
  }

  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  try {
    await connectToDatabase();
    const SharedCaptcha = getSharedCaptchaModel();

    if (req.method === 'GET') {
      const doc = await SharedCaptcha.findOne({ key: 'shared_captcha' }).lean();
      if (!doc || !doc.code) {
        return res.status(200).json({ code: '', session: '', savedAt: null });
      }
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

      if (!code) {
        return res.status(400).json({ error: 'Captcha code is required.' });
      }

      const updated = await SharedCaptcha.findOneAndUpdate(
        { key: 'shared_captcha' },
        {
          $set: {
            code,
            session,
            savedAt: Number.isNaN(savedAt.getTime()) ? new Date() : savedAt,
          },
        },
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
      await SharedCaptcha.deleteOne({ key: 'shared_captcha' });
      return res.status(200).json({ success: true });
    }

    res.setHeader('Allow', ['GET', 'POST', 'DELETE', 'OPTIONS']);
    return res.status(405).json({ error: `Method ${req.method} Not Allowed` });
  } catch (error) {
    console.error('[captcha-store] Error:', error);
    return res.status(500).json({ error: 'Failed to access shared captcha store', details: error.message });
  }
};
