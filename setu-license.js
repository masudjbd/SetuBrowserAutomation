// License module — open-source build. All runs are unrestricted.

export const PLAN_FREE = "free";
export const PLAN_PRO = "pro";
export const PLAN_LIFETIME = "lifetime";

export const UPGRADE_REQUIRED = "SETU_UPGRADE_REQUIRED";
export const UPGRADE_REQUIRED_MESSAGE = "Upgrade required.";

export async function getLicense() {
  return { plan: PLAN_LIFETIME, interval: "lifetime", remaining: Infinity, periodEnd: null, cached: true };
}

export async function incrementUsage() {
  return { plan: PLAN_LIFETIME, interval: "lifetime", remaining: Infinity };
}

export async function ensureCanRun() {
  return { plan: PLAN_LIFETIME, remaining: Infinity };
}

export async function startCheckout() {
  return { url: null, mock: true };
}

export async function openCustomerPortal() {
  return { url: null, mock: true };
}

export async function resetMockState() {}
