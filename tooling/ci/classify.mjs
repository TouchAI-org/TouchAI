/**
 * The one change classifier every gating workflow uses.
 *
 * It used to exist four times: `ci.yml`, `e2e-smoke.yml`, `security.yml` and
 * `visual-components.yml` each carried their own copy of the same 100–200 lines of
 * pagination, caps, rename expansion and pull-request file handling. The copies drifted —
 * `security.yml` knew that `product.json` is compiled into the binary (it is
 * `include_str!`'d), `ci.yml` did not, so a product-config change skipped the Rust
 * checks that would have compiled it.
 *
 * The predicates below are not one flag with four readers. `desktop_changed` means
 * different things to different workflows, and that is deliberate: a change under
 * `tooling/architecture/` must re-run the JS architecture tests but cannot affect the
 * WebView2 end-to-end suite, so forcing one shared flag would either over-run the
 * Windows suite or under-run the frontend tests. What is shared is the plumbing — how a
 * file list is obtained, validated, capped and expanded across renames — and the
 * predicates themselves, each named for the question it answers.
 *
 * The file is loaded by `.github/actions/classify` through `actions/github-script`, so
 * the surface is exactly the `context`, `github` and `core` objects that script is given.
 * Tests call `runClassification` with the same three objects, which is what lets the
 * workflow assertions keep checking the real decision logic instead of a copy of it.
 */

/** Release notes are prose as far as every runtime job is concerned. */
const RELEASE_NOTES = /^apps\/desktop\/release-notes\/[^/]+\.json$/;

/** Prose-only paths: nothing here can change a compiled artifact. */
const DOCS = [
    /^docs\//,
    /^[^/]+\.md$/,
    /^COPYING$/,
    /^\.github\/ISSUE_TEMPLATE\//,
    /^\.github\/dependabot\.yml$/,
    /^\.github\/labeler\.yml$/,
    /^\.github\/labels\.yml$/,
    /^\.github\/pull_request_template\.md$/,
    /^CLAUDE\.md$/,
    /^CODE_OF_CONDUCT\.md$/,
    /^CONTRIBUTING\.md$/,
    /^README\.en\.md$/,
    /^README\.md$/,
    /^SECURITY\.md$/,
    /^SUPPORT\.md$/,
    RELEASE_NOTES,
];

/**
 * The application runtime: what the WebView2 end-to-end suite drives. Test tooling and
 * lint configuration are excluded on purpose — editing `eslint.config.js` cannot change
 * what the app does, and the suite costs eleven minutes on a Windows runner.
 */
const APP_RUNTIME = [
    /^apps\/desktop\//,
    /^packages\//,
    /^package\.json$/,
    /^pnpm-lock\.yaml$/,
    /^pnpm-workspace\.yaml$/,
    /^\.cargo\//,
    /^Cargo\.toml$/,
    /^Cargo\.lock$/,
    /^rust-toolchain$/,
    /^rust-toolchain\.toml$/,
    /^\.github\/workflows\/e2e-smoke\.yml$/,
];

/** The desktop workspace plus everything its own checks read. */
const DESKTOP_CI = [
    ...APP_RUNTIME,
    /^tooling\/architecture\//,
    /^tooling\/design\//,
    /^tests\/ci\/architecture\//,
    /^tests\/ci\/design-system\//,
    /^vitest\.ci\.config\.ts$/,
    /^eslint\.config\.js$/,
    /^\.prettierrc$/,
    /^\.prettierignore$/,
    /^\.github\/workflows\/ci\.yml$/,
    /^\.github\/workflows\/ui-preview\.yml$/,
    /^\.github\/ui-preview\//,
    /^tests\/ci\/ui-preview\//,
];

/**
 * Rust that has to compile again. `src-tauri/` is taken whole rather than by extension:
 * capabilities, icons, the Windows manifest and `tauri.conf.json` all feed the build, so
 * a change to any of them is a rebuild even when no `.rs` file moved. `product.json` is
 * `include_str!`'d by `core/product_config.rs`, and `build.rs` inlines the database
 * artifacts.
 */
const RUST = [
    /^apps\/desktop\/src-tauri\//,
    /^apps\/desktop\/product\.json$/,
    /^apps\/desktop\/src\/database\/(?:drizzle|artifacts)\//,
    /^\.cargo\//,
    /^Cargo\.toml$/,
    /^Cargo\.lock$/,
    /^rust-toolchain$/,
    /^rust-toolchain\.toml$/,
    /^\.github\/workflows\/ci\.yml$/,
    /^\.github\/workflows\/security\.yml$/,
];

/** The separately compiled native messaging host and its CI gate. */
const NATIVE_HOST = [/^apps\/desktop\/native-host\//, /^\.github\/workflows\/ci\.yml$/];

/** The marketing/docs site build. */
const SITE = [
    /^apps\/site\//,
    /^packages\//,
    /^package\.json$/,
    /^pnpm-lock\.yaml$/,
    /^pnpm-workspace\.yaml$/,
    /^\.prettierrc$/,
    /^\.prettierignore$/,
    /^\.github\/workflows\/ci\.yml$/,
];

/**
 * Component visual baselines. The suites under `tests/visual` and the Storybook harness
 * change the renderer even when no product component does, which is why they are listed.
 */
const UI = [
    /^apps\/desktop\/src\/components\//,
    /^apps\/desktop\/src\/styles\//,
    /^apps\/desktop\/src\/views\//,
    /^apps\/desktop\/tests\/visual\//,
    /^apps\/desktop\/\.storybook\//,
    // Storybook imports the font provisioning helper from here, so a change to it moves
    // every component baseline without touching a component.
    /^apps\/desktop\/e2e-tests\/e2e-font\.js$/,
    /^apps\/desktop\/playwright\.config\.ts$/,
    /^apps\/desktop\/package\.json$/,
    /^packages\//,
    /^package\.json$/,
    /^pnpm-workspace\.yaml$/,
    /^pnpm-lock\.yaml$/,
    /^\.github\/workflows\/visual-components\.yml$/,
];

/**
 * A workflow names the outputs it needs; this table maps each one to its predicate and
 * the value an unclassifiable inventory has to produce. "Assume yes" for a compiled job
 * and "assume no" for prose are the safe directions: a skipped build is a gate that did
 * not run, while a skipped docs job only costs a runner minute.
 */
const DOMAINS = {
    docs: { output: 'docs_only', matches: (names) => names.every(matchesAny(DOCS)), full: 'false' },
    'desktop-ci': {
        output: 'desktop_changed',
        // Release notes live under `apps/desktop/`, so the prose answer wins before the
        // path answer can claim the change is a runtime one.
        matches: (names, docsOnly) => !docsOnly && names.some(matchesAny(DESKTOP_CI)),
        full: 'true',
    },
    'desktop-e2e': {
        output: 'desktop_changed',
        matches: (names, docsOnly) => !docsOnly && names.some(matchesAny(APP_RUNTIME)),
        full: 'true',
    },
    rust: {
        output: 'rust_changed',
        matches: (names) => names.some(matchesAny(RUST)),
        full: 'true',
    },
    'native-host': {
        output: 'native_host_changed',
        matches: (names) => names.some(matchesAny(NATIVE_HOST)),
        full: 'true',
    },
    site: {
        output: 'site_changed',
        matches: (names) => names.some(matchesAny(SITE)),
        full: 'true',
    },
    'release-notes': {
        output: 'release_notes_changed',
        matches: (names) => names.some((name) => RELEASE_NOTES.test(name)),
        full: 'true',
    },
    ui: { output: 'ui_changed', matches: (names) => names.some(matchesAny(UI)), full: 'true' },
};

function matchesAny(patterns) {
    return (name) => patterns.some((pattern) => pattern.test(name));
}

const validFilename = (value) => typeof value === 'string' && value.trim().length > 0;

/**
 * A truncated or malformed inventory must never read as "nothing relevant changed": an
 * empty list makes every `every(...)` true, which would classify a broken API response as
 * a docs-only pull request and skip every gate. The caller answers with `full` instead.
 */
function inventoryIsUsable(files) {
    if (!Array.isArray(files) || files.length === 0) {
        return false;
    }

    return files.every((file) => {
        if (file === null || typeof file !== 'object') {
            return false;
        }

        const hasPrevious = Object.prototype.hasOwnProperty.call(file, 'previous_filename');

        return (
            validFilename(file.filename) &&
            (!hasPrevious || validFilename(file.previous_filename)) &&
            (file.status !== 'renamed' || validFilename(file.previous_filename))
        );
    });
}

/** Both sides of a rename count: deleting a component is a change to that component. */
function changedFilenames(files) {
    return files.flatMap((file) =>
        file.previous_filename ? [file.filename, file.previous_filename] : [file.filename]
    );
}

async function readChangedFiles({ context, github, events }) {
    if (!events.includes(context.eventName)) {
        return null;
    }

    if (context.eventName === 'pull_request') {
        // Classify from the event's own base and head SHAs, not from the pull request's
        // current file list. `pulls.listFiles` describes whatever the branch looks like
        // when it is read, so a pull request that moves mid-run — even one that moves and
        // moves back — can be judged by another revision's diff. A comparison of two
        // immutable SHAs cannot drift, and it is the same pair the run checks out.
        const base = context.payload.pull_request?.base?.sha;
        const head = context.payload.pull_request?.head?.sha;

        if (!base || !head) {
            return null;
        }

        const comparison = await github.rest.repos.compareCommits({
            ...context.repo,
            base,
            head,
        });
        const files = comparison.data.files ?? [];

        // The comparison endpoint caps at 300 files with no way to page past the cap, so
        // anything at the cap is incomplete and has to be treated as unclassifiable.
        if (!Array.isArray(files) || files.length === 0 || files.length >= 300) {
            return null;
        }

        return files;
    }

    if (context.eventName === 'push' || context.eventName === 'merge_group') {
        const before =
            context.eventName === 'merge_group'
                ? context.payload.merge_group?.base_sha
                : context.payload.before;
        const after =
            context.eventName === 'merge_group'
                ? context.payload.merge_group?.head_sha
                : context.payload.after;

        if (!before || !after || /^0+$/.test(before)) {
            return null;
        }

        const comparison = await github.rest.repos.compareCommits({
            ...context.repo,
            base: before,
            head: after,
        });
        const files = comparison.data.files ?? [];

        // A comparison is capped by the API at 300 files with no way to ask for more, so
        // anything at or above the cap is incomplete by definition.
        if (!Array.isArray(files) || files.length >= 300) {
            return null;
        }

        return files;
    }

    // Schedules, dispatches and anything new: no pull request to inspect, so every
    // compiled job runs.
    return null;
}

/**
 * @param {{
 *   domains: string[],
 *   context: Record<string, any>,
 *   github: Record<string, any>,
 *   core: { setOutput: (name: string, value: string) => void },
 *   events?: string[],
 * }} options
 */
export async function runClassification({
    domains,
    context,
    github,
    core,
    events = ['pull_request', 'push', 'merge_group'],
}) {
    const unknown = domains.filter((domain) => DOMAINS[domain] === undefined);

    if (unknown.length > 0) {
        throw new Error(`Unknown change domains: ${unknown.join(', ')}`);
    }

    // An unreadable inventory is the same answer as a truncated one: validate everything.
    // Letting the API error fail the job turns a transient outage or a mis-scoped token
    // into a blocked pull request, and the fallback is the safe direction anyway.
    let files = null;

    try {
        files = await readChangedFiles({ context, github, events });
    } catch (error) {
        core.warning?.(
            `Change classification failed (${error instanceof Error ? error.message : String(error)}); validating everything.`
        );
    }

    const usable = files !== null && inventoryIsUsable(files);
    const names = usable ? changedFilenames(files) : [];
    const docsOnly = usable && names.every(matchesAny(DOCS));

    for (const domain of domains) {
        const rule = DOMAINS[domain];
        const changed = usable ? rule.matches(names, docsOnly) : rule.full === 'true';

        core.setOutput(rule.output, changed ? 'true' : 'false');
    }
}

export const patterns = {
    DOCS,
    RELEASE_NOTES,
    APP_RUNTIME,
    DESKTOP_CI,
    RUST,
    NATIVE_HOST,
    SITE,
    UI,
};
