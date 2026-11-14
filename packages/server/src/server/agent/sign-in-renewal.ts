/**
 * What came of renewing an agent's stored sign-in.
 * `signed_out`: the vendor no longer accepts the sign-in, so only signing in again helps.
 * `failed`: it could not be renewed just now (offline, say); asking again later may work.
 */
export type SignInRenewal = "renewed" | "signed_out" | "failed";

/** Why Ganger asks: the access token ran out, or the vendor turned it away early. */
export type SignInRenewalReason = "expired" | "rejected";
