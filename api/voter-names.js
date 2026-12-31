const { connectToSecondaryDatabase } = require('../lib/db');
const getVoterNameModel = require('../lib/models/VoterName');
const { saveUniqueVoterName, extractVoterNameParts } = require('../lib/voterNameStore');

/**
 * GET /api/voter-names
 * Returns all unique English + Nepali names saved from voterlist responses.
 * POST /api/voter-names
 * Saves a unique English + Nepali name pair (only names, no other PII).
 */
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
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();

  try {
    await connectToSecondaryDatabase();
    const VoterName = await getVoterNameModel();

    if (req.method === 'GET') {
      let names = await VoterName.find(
        {},
        {
          _id: 0,
          fullNameEn: 1,
          firstNameEn: 1,
          middleNameEn: 1,
          lastNameEn: 1,
          fullNameNp: 1,
          firstNameNp: 1,
          middleNameNp: 1,
          lastNameNp: 1,
          hitCount: 1,
          lastSeenAt: 1,
        }
      )
        .sort({ hitCount: -1, lastSeenAt: -1 })
        .lean();

      // One-time automatic backfill from existing VoterListRecord collection if VoterName is empty
      if (names.length === 0) {
        try {
          const getVoterListRecordModel = require('../lib/models/VoterListRecord');
          const VoterListRecord = await getVoterListRecordModel();
          const existingRecords = await VoterListRecord.find({}, { profileData: 1, rawPayload: 1 }).lean();
          const bulkOps = [];
          const seenKeys = new Set();

          for (const rec of existingRecords) {
            const payload = (rec.profileData && Object.keys(rec.profileData).length > 0)
              ? rec.profileData
              : (rec.rawPayload || {});
            const parts = extractVoterNameParts(payload);
            if (!parts.fullNameEn && !parts.fullNameNp) continue;
            const uniqueKey = `${parts.fullNameEn}::${parts.fullNameNp}`;
            if (seenKeys.has(uniqueKey)) continue;
            seenKeys.add(uniqueKey);

            bulkOps.push({
              updateOne: {
                filter: { uniqueKey },
                update: {
                  $set: {
                    fullNameEn: parts.fullNameEn,
                    firstNameEn: parts.firstNameEn,
                    middleNameEn: parts.middleNameEn,
                    lastNameEn: parts.lastNameEn,
                    fullNameNp: parts.fullNameNp,
                    firstNameNp: parts.firstNameNp,
                    middleNameNp: parts.middleNameNp,
                    lastNameNp: parts.lastNameNp,
                    lastSeenAt: new Date(),
                  },
                  $setOnInsert: { uniqueKey, hitCount: 1 },
                },
                upsert: true,
              },
            });
          }

          if (bulkOps.length > 0) {
            await VoterName.bulkWrite(bulkOps, { ordered: false });
            names = await VoterName.find(
              {},
              {
                _id: 0,
                fullNameEn: 1,
                firstNameEn: 1,
                middleNameEn: 1,
                lastNameEn: 1,
                fullNameNp: 1,
                firstNameNp: 1,
                middleNameNp: 1,
                lastNameNp: 1,
                hitCount: 1,
                lastSeenAt: 1,
              }
            )
              .sort({ hitCount: -1, lastSeenAt: -1 })
              .lean();
          }
        } catch (backfillErr) {
          console.warn('[voter-names] Backfill skipped:', backfillErr.message);
        }
      }

      return res.status(200).json({
        success: true,
        count: names.length,
        names,
      });
    }

    if (req.method === 'POST') {
      const body = req.body || {};
      const saved = await saveUniqueVoterName(body);
      if (!saved) {
        return res.status(400).json({ success: false, error: 'No valid English or Nepali name provided.' });
      }
      return res.status(200).json({
        success: true,
        name: {
          fullNameEn: saved.fullNameEn,
          firstNameEn: saved.firstNameEn,
          middleNameEn: saved.middleNameEn,
          lastNameEn: saved.lastNameEn,
          fullNameNp: saved.fullNameNp,
          firstNameNp: saved.firstNameNp,
          middleNameNp: saved.middleNameNp,
          lastNameNp: saved.lastNameNp,
          hitCount: saved.hitCount,
          lastSeenAt: saved.lastSeenAt,
        },
      });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    console.error('[voter-names] Error:', err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
};
