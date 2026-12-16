// Require suites in one process: shared navigation harness registers only once.
require('./v2.test.cjs');
require('./sidepanel.test.cjs');
require('./maplibre.test.cjs');
require('./map-parent.test.cjs');
require('./map-style.test.cjs');
require('./map-warnings.test.cjs');
require('./map-persistence.test.cjs');
require('./editor-races.test.cjs');
require('./private-language.test.cjs');

require('./v22.test.cjs');
require('./bugfix.test.cjs');
require('./dnr-atomic.test.cjs');
require('./runtime-fixes.test.cjs');
require('./transition-ui.test.cjs');
require('./runtime23.test.cjs');
require('./ui23.test.cjs');
require('./diagnostics23.test.cjs');
require('./runtime23-review.test.cjs');
require('./worker-geolocation.test.cjs');
require('./worker-lifecycle.test.cjs');
require('./closure-known-bugs.test.cjs');
require('./coverage-fixes.test.cjs');
require('./v240.test.cjs');
require('./v240-review-fix.test.cjs');
require('./browser-trust.test.cjs');
require('./timezone-v250.test.cjs');

require('./architecture.test.cjs');

require('./region.test.cjs');
require('./environment-store.test.cjs');
require('./modules.test.cjs');

require('./webrtc-policy.test.cjs');

require('./fallback.test.cjs');

require('./precision.test.cjs');
