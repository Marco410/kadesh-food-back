const { getUserDB } = require("../services/user.service");
const { verifyToken, generateAccessToken, generateRefreshToken } = require("../utils/jwt");
const { ROLES } = require("../config/user.config");
const { getAdminUserDB } = require("../services/superadmin.service");
const { getTenantById, addRefreshTokenDB } = require("../services/auth.service");
const { CONFIG } = require("../config");
const { getRefreshTokenCandidates, getVerifiedRefreshTokens } = require("../utils/refreshTokens");

exports.isLoggedIn = (req, res, next) => {
    // Prefer the Authorization header (managed by the front) over the cookie,
    // which may be stale or belong to another session.
    const headerToken =
        req.headers.authorization && req.headers.authorization.startsWith('Bearer')
            ? req.headers.authorization.split(" ")[1]
            : null;
    const tokens = [...new Set([headerToken, req.cookies.accessToken].filter(Boolean))];

    if(tokens.length === 0) {
        return res.status(401).json({
            success: false,
            message: req.__("login_again_to_access")
        });
    }
    req.token = tokens[0];
    req.tokenCandidates = tokens;
    next();
} 

exports.isAuthenticated = async (req, res, next) => {
  try {
    const candidates = req.tokenCandidates || [req.token || req.cookies.accessToken].filter(Boolean);
    if (candidates.length === 0) throw new Error("No token");

    // Use the first token that verifies (header first, then cookie).
    let decoded;
    for (const candidate of candidates) {
        try {
            decoded = verifyToken(candidate);
            break;
        } catch {
            // try the next candidate
        }
    }
    if (!decoded) throw new Error("Invalid token");
    
    // if(decoded.tenant_id){
    //      const tenant = await getTenantById(decoded.tenant_id);
    //     if (!tenant) throw new Error("Tenant not found");

    //     if (decoded.tokenVersion !== tenant.token_version) {
    //       throw new Error("Token version mismatch");
    //     }
    // }
    
   

    // if(decoded.tenant_id) {
    //     const tenant = await getTenantById(decoded.tenant_id);
    //     if (!tenant) throw new Error("Tenant not found");

    //     console.log('Token version:', decoded.tokenVersion, 'Tenant token version:', tenant.token_version);
    //     // 🔄 Token outdated → refresh silently
    //     if (decoded.tokenVersion !== tenant.token_version) {
    //       const user = await getUserDB(decoded.username, decoded.tenant_id);

    //       const payload = {
    //         tenant_id: user.tenant_id,
    //         username: user.username,
    //         name: user.name,
    //         role: user.role,
    //         is_active: user.is_active,
    //         tokenVersion: tenant.token_version,
    //       };

    //       const newAccessToken = generateAccessToken(payload);
    //       const newRefreshToken = generateRefreshToken(payload);

    //       console.log(newAccessToken);
    //       console.log("refreshtoken",newRefreshToken);

    //       const cookieOptions = {
    //         expires: new Date(Date.now() + Number(CONFIG.COOKIE_EXPIRY)),
    //         httpOnly: true,
    //         domain: CONFIG.FRONTEND_DOMAIN_COOKIE,
    //         sameSite: false,
    //         secure: process.env.NODE_ENV === "production",
    //         path: "/",
    //       };


    //       const refreshTokenExpiry = new Date(
    //         Date.now() + Number(CONFIG.COOKIE_EXPIRY_REFRESH)
    //       );



    //       res.cookie("accessToken", newAccessToken, cookieOptions);
    //       res.cookie("refreshToken", newRefreshToken, {
    //         ...cookieOptions,
    //         expires: refreshTokenExpiry,
    //       });

    //       const deviceIP = req.connection.remoteAddress;
    //       const deviceName = `${deviceDetails.platform}\nBrowser: ${deviceDetails.browser}`;
    //       const deviceLocation = "";
    //       await addRefreshTokenDB(user.username, newRefreshToken, refreshTokenExpiry, deviceIP, deviceName, deviceLocation, user.tenant_id);

    //       // ✅ update decoded user
    //       req.user = payload;
    //       return next();
    //     }
    // }
    req.user = decoded;
    return next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: req.__("operation_not_allowed"),
    });
  }
};


exports.isSubscriptionActive = async (req, res, next) => {
    const user = req.user;

    // Fetch fresh tenant/subscription info
    const tenant = await getTenantById(user.tenant_id);
    if(tenant?.is_active == 1) {
        return next();
    } else {
        return res.status(402).json({
            success: false,
            message: req.__("subscription_cancelled_no_longer_charged")
        });
    }
};

exports.hasRefreshToken = (req, res, next) => {
    const verified = getVerifiedRefreshTokens(req);

    if(verified.length === 0) {
        const hadToken = getRefreshTokenCandidates(req).length > 0;
        if (hadToken) {
            console.error("Refresh token rejected: no candidate passed JWT verification");
            const cookieOptions = {
                expires: new Date(Date.now()),
                httpOnly: true,
                domain: CONFIG.FRONTEND_DOMAIN_COOKIE,
                sameSite: false,
                secure: process.env.NODE_ENV == "production",
                path: "/"
            };
            res.clearCookie('accessToken', cookieOptions);
            res.clearCookie('refreshToken', cookieOptions);
            res.clearCookie('kadeshfood__authenticated', {
                expires: new Date(Date.now()),
                domain: CONFIG.FRONTEND_DOMAIN_COOKIE,
                sameSite: false,
                secure: process.env.NODE_ENV == "production",
                path: "/"
            });
        }

        return res.status(401).json({
            success: false,
            loginNeeded: true,
            message: req.__("login_again_to_access")
        });
    }

    req.verifiedRefreshTokens = verified;
    req.user = verified[0].decoded;
    req.refreshToken = verified[0].token;
    next();
} 

function parsePlanFeatures(features) {
    if (Array.isArray(features)) return features;
    if (!features) return [];
    try {
        const parsed = JSON.parse(features);
        if (Array.isArray(parsed)) return parsed;
    } catch {
        // Not JSON: fall back to a comma-separated list.
    }
    return String(features).split(",").map((s) => s.trim()).filter(Boolean);
}

exports.authorize = (requiredScopes) => {
    return async (req, res, next) => {
        try {
            // const {username, scope: userScopes, tenant_id} = req.user;
            const {username,  tenant_id, planFeatures,  scope: userScopes} = req.user;
        
            const user = await getUserDB(username, tenant_id);

            if(!user) {
                return res.status(401).json({
                    success: false,
                    message: req.__("operation_not_allowed")
                });
            }


            // const isSame =
            //   Array.isArray(user.plan_features) &&
            //   Array.isArray(planFeatures) &&
            //   user.plan_features.length === planFeatures.length &&
            //   user.plan_features.every((f, i) => f === planFeatures[i]);

            // if (!isSame) {
            //   return res.status(403).json({
            //     success: false,
            //     message: req.__("operation_not_allowed"),
            //   });
            // }

            // Compare against the list of plan features, not the raw JSON text,
            // so "CUSTOMERS" does not match inside "MANAGE_CUSTOMERS".
            const userPlanScopesArr = parsePlanFeatures(user.plan_features);

            const hasAccess = requiredScopes.some((scope)=> userPlanScopesArr.includes(scope));

            if(!hasAccess) {
                return res.status(403).json({
                    success: false,
                    message: req.__("operation_not_allowed")
                });
            }

            if(user.role == ROLES.ADMIN) {
                return next();
            }

            // const isSameScope =
            //   user.scope?.length === userScopes?.length &&
            //   user.scope.every(s => userScopes.includes(s));

            // if (!isSameScope) {
            //   return res.status(403).json({
            //     success: false,
            //     message: req.__("operation_not_allowed"),
            //   });
            // }

            const userScopesArr = (user.scope || "").split(",").map(s=>s.trim()).filter(Boolean);

            const isOperationAllowed = requiredScopes.some((scope)=>userScopesArr.includes(scope));

            if(!isOperationAllowed) {
                return res.status(403).json({
                    success: false, 
                    message: req.__("operation_not_allowed")
                });
            }
            next();

        } catch (error) {
            console.error(error);
            return res.status(500).json({
                success: false,
                message: req.__("something_went_wrong_try_later")
            });
        }
    };
}

exports.isSuperAdmin = async (req, res, next) => {
    try {
        const {username, role} = req.user;
    
        const user = await getAdminUserDB(username);

        if(!user) {
            return res.status(401).json({
                success: false, 
                message: req.__("operation_not_allowed")
            });
        }

        next();

    } catch (error) {
        console.error(error);
        return res.status(500).json({
            success: false,
            message: req.__("something_went_wrong_try_later")
        });
    }
}
