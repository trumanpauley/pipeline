/**
 * Funding options for a priced route: a port of `app.funding_options` (migration 0006). Pure.
 *
 * - personal: covers min(price, balance).
 * - one entry per org the requester belongs to whose karma policy is enabled (and, if the policy lists
 *   eligible communities, where the requester is an active member of one), ordered by org name;
 *   covers = 0 if the price exceeds max_price_per_request, else max(0, min(price, org balance,
 *   per_member_cap − spent this period)). Only when economy `institutional.can_fund_member_requests`.
 */

export interface FundingOptionOut { account: 'personal' | 'organization'; org_id?: string; label: string; covers: number }

export interface OrgFundingFacts {
  org_id: string;
  name: string;
  /** A policy row exists and is enabled. */
  enabled: boolean;
  /** The requester is an active member of an eligible community (true when the policy lists none). */
  eligible: boolean;
  per_member_cap: number;
  max_price_per_request: number | null;
  org_balance: number;
  /** Karma this member has committed from this org this period (holds that were not refunded). */
  spent_this_period: number;
}

export function fundingOptions(price: number, personalBalance: number, orgs: OrgFundingFacts[], canFundMemberRequests = true): FundingOptionOut[] {
  const out: FundingOptionOut[] = [{ account: 'personal', label: 'Your karma', covers: Math.min(price, personalBalance) }];
  if (!canFundMemberRequests) return out;
  const eligible = orgs.filter((o) => o.enabled && o.eligible).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const o of eligible) {
    const covers = o.max_price_per_request !== null && price > o.max_price_per_request
      ? 0
      : Math.max(0, Math.min(price, o.org_balance, o.per_member_cap - o.spent_this_period));
    out.push({ account: 'organization', org_id: o.org_id, label: `${o.name} budget`, covers });
  }
  return out;
}
