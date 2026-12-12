const { verifyToken } = require("./jwt");
const { verifyRefreshTokenDB } = require("../services/auth.service");

// The front sends the token it manages explicitly (x-refresh-token header).
// Cookies can be stale (an old session, another environment on the same
// parent domain) or blocked by the browser, so they only act as a fallback.
exports.getRefreshTokenCandidates = (req) => {
  const candidates = [
    req.headers["x-refresh-token"],
    req.body?.refreshToken,
    req.cookies?.refreshToken,
  ].filter((token) => typeof token === "string" && token && token !== "undefined");

  return [...new Set(candidates)];
};

// Candidates whose JWT is valid (signature, issuer, not expired).
exports.getVerifiedRefreshTokens = (req) => {
  const verified = [];
  for (const token of exports.getRefreshTokenCandidates(req)) {
    try {
      verified.push({ token, decoded: verifyToken(token) });
    } catch {
      // invalid or expired: try the next one
    }
  }
  return verified;
};

// First candidate that is a valid JWT and still registered in the DB.
// Only does more than one lookup when the first candidate is stale.
exports.findActiveRefreshToken = async (req) => {
  const verified = req.verifiedRefreshTokens || exports.getVerifiedRefreshTokens(req);
  for (const candidate of verified) {
    const exists = await verifyRefreshTokenDB(candidate.token);
    if (exists) return candidate;
  }
  return null;
};
