import { withSystemLists } from '../systemLists.js';
import { Request, Router } from 'express';
import { store } from '../db.js';
import { modulesIn } from '../modules.js';
import { tellDates } from '../ownRecords.js';
import { modulesFor } from './ownModule.js';
import { activityVisible, shapeRecord, viewerOf, visible } from '../access.js';
import { policies, rulesInForce } from '../ruleEngine.js';
import { requireAuth } from '../middleware/auth.js';
import { DEMO_BANK_ID, publicBank } from '../banks.js';
import { apiBase } from './auth.js';
import { publicUser } from '../userView.js';
import { publishedCards } from './cards.js';

export const bootstrapRouter = Router();

// Identity of the signed-in user's bank for the app shell: name, logo, colour and region.
function bankProfile(req: Request) {
  const bank = req.bank!;
  const shown = publicBank(bank, apiBase(req));
  return {
    id: bank.id,
    name: bank.displayName,
    // The demo bank may still take its logo from the environment, as before 3.0.
    logoUrl: shown.logoUrl ?? (bank.id === DEMO_BANK_ID ? process.env.BANK_LOGO_URL?.trim() || null : null),
    loginImageUrl: shown.loginImageUrl,
    color: bank.profile.brandColor || null,
    currency: bank.profile.currency,
    locale: bank.profile.locale,
    timezone: bank.profile.timezone,
  };
}

// One combined payload shaped like buildSeedData()'s return value, for the client's
// initStore() to pre-warm its cache with every collection at boot.
bootstrapRouter.get('/', requireAuth, (req, res) => {
  // Only the records this person's role lets them see, hidden fields left out and masked ones masked.
  const viewer = viewerOf(req.user!);
  const mine = <T extends { id: string }>(module: string, rows: T[]) =>
    visible(viewer, module, rows as never[]).map((r) => shapeRecord(viewer, module, r)) as unknown as T[];
  tellDates(viewer.id);
  const modules = modulesFor(req);
  res.json({
    // The bank's own modules this person may open (and names it gave the built-in ones), then their records.
    modules,
    ...Object.fromEntries(modules.filter((m) => m.own).map((m) => [m.id, mine(m.id, store[m.id as 'ownRecords'].all())])),
    bankProfile: bankProfile(req),
    users: store.users.all().map(publicUser),
    // Every module whose records are guarded.
    ...Object.fromEntries(modulesIn('guard').map((m) => [m, mine(m, store[m].all() as { id: string }[])])),
    activities: store.activities.all().filter((a) => activityVisible(viewer, a)),
    // Only this person's bell items (finding R2).
    notifications: store.notifications.all().filter((n) => n.userId === req.user!.id),
    customFieldDefs: store.customFieldDefs.all(),
    layouts: store.layouts.all(),
    roleDefs: store.roleDefs.all(),
    // The rules in force (before Setup's first publish: the 2.x assignment and dedupe rules), for form previews.
    setupRules: rulesInForce(),
    recordTypes: store.recordTypes.all(),
    orgUnits: store.orgUnits.all(),
    policies: [policies()],
    statusCodeSets: withSystemLists(store.statusCodeSets.all()),
    slaConfigs: store.slaConfigs.all(),
    slaRules: store.slaRules.all(),
    quoteSettings: store.quoteSettings.all(),
    pageLayouts: store.pageLayouts.all(),
    autoFlowProcesses: store.autoFlowProcesses.all(),
    audit: store.audit.all(),
    // Published cards only (Card Builder); each person's view of them is worked out in the browser.
    cardDefs: publishedCards(),
  });
});
