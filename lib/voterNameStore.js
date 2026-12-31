const getVoterNameModel = require('./models/VoterName');

/**
 * Normalizes outer whitespace and collapses runs of spaces while preserving
 * exact Nepali Unicode codepoints (ZWJ, ZWNJ, nukta, chandrabindu, etc.).
 */
function cleanRawNepali(value) {
  if (!value) return '';
  return String(value).replace(/[^\S\r\n]+/g, ' ').trim();
}

function cleanEnglish(value) {
  if (!value) return '';
  return String(value).replace(/\s+/g, ' ').trim().toUpperCase();
}

/**
 * Extracts ONLY the English and Nepali name parts from a voterlist response payload.
 * Never stores NIN, DOB, citizenship, address, or any other PII.
 */
function extractVoterNameParts(payload = {}) {
  const data = payload && typeof payload === 'object' ? (payload.data && typeof payload.data === 'object' ? payload.data : payload) : {};

  let firstNameEn = cleanEnglish(data.VoterFirstNameEn || data.FirstName || data.givenEn || '');
  let middleNameEn = cleanEnglish(data.VoterMiddleNameEn || data.MiddleName || '');
  let lastNameEn = cleanEnglish(data.VoterLastNameEn || data.LastName || data.surnameEn || '');

  let fullNameEn = cleanEnglish(
    data.fullNameEn ||
    [firstNameEn, middleNameEn, lastNameEn].filter(Boolean).join(' ')
  );

  // If only fullNameEn was provided, split into parts
  if (fullNameEn && !firstNameEn) {
    const parts = fullNameEn.split(' ').filter(Boolean);
    firstNameEn = parts[0] || '';
    if (parts.length === 2) {
      lastNameEn = parts[1];
    } else if (parts.length >= 3) {
      middleNameEn = parts.slice(1, -1).join(' ');
      lastNameEn = parts[parts.length - 1];
    }
  }

  let firstNameNp = cleanRawNepali(data.VoterFirstName || data.FirstNameNp || data.VoterFirstNameNp || data.givenNp || '');
  let middleNameNp = cleanRawNepali(data.VoterMiddleName || data.MiddleNameNp || data.VoterMiddleNameNp || '');
  let lastNameNp = cleanRawNepali(data.VoterLastName || data.LastNameNp || data.VoterLastNameNp || data.surnameNp || '');

  let fullNameNp = cleanRawNepali(
    data.fullNameNp ||
    [firstNameNp, middleNameNp, lastNameNp].filter(Boolean).join(' ')
  );

  if (fullNameNp && !firstNameNp) {
    const parts = fullNameNp.split(' ').filter(Boolean);
    firstNameNp = parts[0] || '';
    if (parts.length === 2) {
      lastNameNp = parts[1];
    } else if (parts.length >= 3) {
      middleNameNp = parts.slice(1, -1).join(' ');
      lastNameNp = parts[parts.length - 1];
    }
  }

  return {
    fullNameEn,
    firstNameEn,
    middleNameEn,
    lastNameEn,
    fullNameNp,
    firstNameNp,
    middleNameNp,
    lastNameNp,
  };
}

/**
 * Upserts a unique (fullNameEn, fullNameNp) pair into the VoterName collection.
 * Safe and non-throwing so it never breaks voter-search responses.
 */
async function saveUniqueVoterName(payload) {
  try {
    const parts = extractVoterNameParts(payload);
    if (!parts.fullNameEn && !parts.fullNameNp) {
      return null;
    }

    const uniqueKey = `${parts.fullNameEn}::${parts.fullNameNp}`;
    const VoterName = await getVoterNameModel();

    const doc = await VoterName.findOneAndUpdate(
      { uniqueKey },
      {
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
        $inc: { hitCount: 1 },
        $setOnInsert: { uniqueKey },
      },
      { upsert: true, new: true, lean: true }
    );

    return doc;
  } catch (err) {
    console.error('[voterNameStore] Failed to save unique voter name:', err.message);
    return null;
  }
}

module.exports = {
  extractVoterNameParts,
  saveUniqueVoterName,
  cleanRawNepali,
  cleanEnglish,
};
