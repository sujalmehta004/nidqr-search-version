const mongoose = require('mongoose');
const { connectToSecondaryDatabase } = require('../db');

let cachedModel = null;

/**
 * Returns the VoterName Mongoose model connected to the secondary (VoterList) database.
 * Stores ONLY unique English & Nepali names extracted from voterlist responses.
 */
async function getVoterNameModel() {
  if (cachedModel) {
    return cachedModel;
  }

  const secondaryConnection = await connectToSecondaryDatabase();
  const schema = new mongoose.Schema({
    uniqueKey: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    fullNameEn: {
      type: String,
      default: '',
      trim: true,
      uppercase: true,
      index: true,
    },
    firstNameEn: {
      type: String,
      default: '',
      trim: true,
      uppercase: true,
    },
    middleNameEn: {
      type: String,
      default: '',
      trim: true,
      uppercase: true,
    },
    lastNameEn: {
      type: String,
      default: '',
      trim: true,
      uppercase: true,
    },
    // Exact raw Nepali strings from the voterlist response (preserving ZWJ/ZWNJ/codepoints)
    fullNameNp: {
      type: String,
      default: '',
      index: true,
    },
    firstNameNp: {
      type: String,
      default: '',
    },
    middleNameNp: {
      type: String,
      default: '',
    },
    lastNameNp: {
      type: String,
      default: '',
    },
    hitCount: {
      type: Number,
      default: 1,
    },
    lastSeenAt: {
      type: Date,
      default: Date.now,
    },
  }, { timestamps: true });

  cachedModel = secondaryConnection.models.VoterName || secondaryConnection.model('VoterName', schema);
  return cachedModel;
}

module.exports = getVoterNameModel;
module.exports.getVoterNameModel = getVoterNameModel;
