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

function hasUsableName(parts) {
  return [parts.fullNameEn, parts.fullNameNp].some((value) =>
    Boolean(value && !['—', '-', 'N/A'].includes(String(value).trim().toUpperCase()))
  );
}

function cleanNamePart(value, cleaner) {
  const cleaned = cleaner(value);
  return ['—', '-', 'N/A'].includes(cleaned.toUpperCase()) ? '' : cleaned;
}

/**
 * Extracts the subject's English and Nepali name parts from a voterlist response.
 * Never stores NIN, DOB, citizenship, address, or other non-name fields.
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

function extractFamilyNameParts(payload = {}) {
  const data = payload && typeof payload === 'object' ? (payload.data && typeof payload.data === 'object' ? payload.data : payload) : {};
  const relatives = [
    { prefix: 'Father', aliases: ['father'] },
    { prefix: 'Mother', aliases: ['mother'] },
    { prefix: 'Grandfather', aliases: ['grandfather'] },
  ];

  return relatives.map(({ prefix, aliases }) => {
    const aliasValue = (suffixes) => {
      for (const alias of aliases) {
        for (const suffix of suffixes) {
          const value = data[`${alias}${suffix}`];
          if (value) return value;
        }
      }
      return '';
    };
    const firstNameEn = cleanNamePart(data[`${prefix}FirstName`] || aliasValue(['FirstNameEn', 'FirstName']) || '', cleanEnglish);
    const middleNameEn = cleanNamePart(data[`${prefix}MiddleName`] || aliasValue(['MiddleNameEn', 'MiddleName']) || '', cleanEnglish);
    const lastNameEn = cleanNamePart(data[`${prefix}LastName`] || aliasValue(['LastNameEn', 'LastName']) || '', cleanEnglish);
    const fullNameEn = cleanNamePart(data[`${prefix}Name`] || aliasValue(['NameEn', 'Name']) || '', cleanEnglish) ||
      [firstNameEn, middleNameEn, lastNameEn].filter(Boolean).join(' ');
    const firstNameNp = cleanNamePart(data[`${prefix}FirstNameLoc`] || data[`${prefix}FirstNameNp`] || aliasValue(['FirstNameLoc', 'FirstNameNp']) || '', cleanRawNepali);
    const middleNameNp = cleanNamePart(data[`${prefix}MiddleNameLoc`] || data[`${prefix}MiddleNameNp`] || aliasValue(['MiddleNameLoc', 'MiddleNameNp']) || '', cleanRawNepali);
    const lastNameNp = cleanNamePart(data[`${prefix}LastNameLoc`] || data[`${prefix}LastNameNp`] || aliasValue(['LastNameLoc', 'LastNameNp']) || '', cleanRawNepali);
    const fullNameNp = cleanNamePart(
      data[`${prefix}NameLoc`] || data[`${prefix}NameNp`] || aliasValue(['NameLoc', 'NameNp']) || '',
      cleanRawNepali
    ) || [firstNameNp, middleNameNp, lastNameNp].filter(Boolean).join(' ');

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
  }).filter(hasUsableName);
}

function extractAllVoterNameParts(payload = {}) {
  const names = [extractVoterNameParts(payload), ...extractFamilyNameParts(payload)]
    .filter(hasUsableName);
  const uniqueNames = new Map();
  for (const parts of names) {
    uniqueNames.set(`${parts.fullNameEn}::${parts.fullNameNp}`, parts);
  }
  return Array.from(uniqueNames.values());
}

/**
 * Upserts the subject and immediate family name pairs into VoterName.
 * Safe and non-throwing so it never breaks voter-search responses.
 */
async function saveUniqueVoterName(payload) {
  try {
    const names = extractAllVoterNameParts(payload);
    if (!names.length) {
      return null;
    }

    const VoterName = await getVoterNameModel();
    let subjectName = null;

    for (const parts of names) {
      const uniqueKey = `${parts.fullNameEn}::${parts.fullNameNp}`;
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
      if (!subjectName) subjectName = doc;
    }

    return subjectName;
  } catch (err) {
    console.error('[voterNameStore] Failed to save unique voter name:', err.message);
    return null;
  }
}

module.exports = {
  extractVoterNameParts,
  extractFamilyNameParts,
  extractAllVoterNameParts,
  saveUniqueVoterName,
  cleanRawNepali,
  cleanEnglish,
};
