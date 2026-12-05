/**
 * A dependency-free subset of the semantic-version range check the DSH host applies to a plugin.
 *
 * The host decides compatibility with `semver.satisfies(runtime, range, { includePrerelease: true })`:
 * a prerelease is ordered by its own identifiers, never excluded by the range's lack of a matching
 * prerelease comparator. The installed plugin cannot ship `semver` (the release archive deliberately
 * carries no dependency tree), and the build must reject a declared SDK that the peer range does not
 * accept, so both call sites share this module instead of two hand-written comparisons.
 *
 * The supported grammar is deliberately narrow: a `||`-separated set of comparator groups, each a
 * whitespace-separated conjunction of `>=`, `>`, `<=`, `<`, `=`-prefixed or bare versions. Anything else -
 * carets, tildes, wildcards, hyphen ranges, `workspace:` protocol - throws `VERSION_RANGE_UNSUPPORTED`
 * rather than passing a version this parser does not understand. A range this file cannot read is a
 * range the plugin cannot honestly claim to check.
 */

const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

/**
 * Parse one exact semantic version.
 * @param {string} text - `major.minor.patch`, optional `-prerelease`, optional `+build`.
 * @returns {{major: number, minor: number, patch: number, prerelease: string[]}} parsed version.
 * @throws {Error} `VERSION_INVALID` for anything the grammar above does not accept.
 */
export function parseVersion(text) {
  if (typeof text !== 'string') throw new Error('VERSION_INVALID');
  const match = VERSION.exec(text.trim());
  if (!match) throw new Error('VERSION_INVALID');
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] === undefined ? [] : match[4].split('.'),
  };
}

/**
 * Order one prerelease identifier against another per SemVer 11.4: numeric identifiers compare
 * numerically and sort before alphanumeric ones, which compare by ASCII code.
 * @param {string} a - left identifier.
 * @param {string} b - right identifier.
 * @returns {number} negative, zero, or positive as `a` sorts before, equal to, or after `b`.
 */
function comparePrereleaseIdentifier(a, b) {
  const numeric = /^(0|[1-9]\d*)$/;
  const aNumeric = numeric.test(a);
  const bNumeric = numeric.test(b);
  if (aNumeric && bNumeric) return Number(a) - Number(b);
  if (aNumeric) return -1;
  if (bNumeric) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Compare two parsed versions by SemVer precedence.
 * @param {ReturnType<typeof parseVersion>} a - left version.
 * @param {ReturnType<typeof parseVersion>} b - right version.
 * @returns {number} negative, zero, or positive as `a` sorts before, equal to, or after `b`.
 */
export function compareVersions(a, b) {
  for (const field of ['major', 'minor', 'patch']) {
    if (a[field] !== b[field]) return a[field] < b[field] ? -1 : 1;
  }
  // A version with no prerelease sorts after the same version with one: 0.3.0 > 0.3.0-0.
  if (a.prerelease.length === 0 || b.prerelease.length === 0) {
    if (a.prerelease.length === b.prerelease.length) return 0;
    return a.prerelease.length === 0 ? 1 : -1;
  }
  const length = Math.max(a.prerelease.length, b.prerelease.length);
  for (let index = 0; index < length; index += 1) {
    const left = a.prerelease[index];
    const right = b.prerelease[index];
    // A shorter identifier list sorts first when every shared identifier is equal.
    if (left === undefined) return -1;
    if (right === undefined) return 1;
    const order = comparePrereleaseIdentifier(left, right);
    if (order !== 0) return order;
  }
  return 0;
}

/**
 * Split a range into its `||` alternatives and each alternative into comparators.
 * @param {string} range - comparator-set range.
 * @returns {{operator: string, version: ReturnType<typeof parseVersion>}[][]} parsed groups.
 * @throws {Error} `VERSION_RANGE_UNSUPPORTED` for grammar this module does not implement.
 */
function parseRange(range) {
  if (typeof range !== 'string' || range.trim() === '') throw new Error('VERSION_RANGE_UNSUPPORTED');
  return range.split('||').map(group => {
    const text = group.trim();
    if (text === '') throw new Error('VERSION_RANGE_UNSUPPORTED');
    const comparators = text.split(/\s+/);
    return comparators.map(comparator => {
      const match = /^(>=|<=|>|<|=)?(.+)$/.exec(comparator);
      const operator = match[1] ?? '=';
      return { operator, version: parseVersion(match[2]) };
    });
  });
}

/**
 * Test whether one exact version satisfies one range under the host's `includePrerelease` rule.
 * @param {string} version - exact candidate version.
 * @param {string} range - comparator-set range, e.g. `>=0.2.2-rc.1 <0.3.0-0`.
 * @returns {boolean} whether the version satisfies every comparator of some alternative.
 * @throws {Error} `VERSION_INVALID` or `VERSION_RANGE_UNSUPPORTED`.
 */
export function satisfiesRange(version, range) {
  const candidate = parseVersion(version);
  return parseRange(range).some(group => group.every(({ operator, version: bound }) => {
    const order = compareVersions(candidate, bound);
    switch (operator) {
      case '>=': return order >= 0;
      case '>': return order > 0;
      case '<=': return order <= 0;
      case '<': return order < 0;
      default: return order === 0;
    }
  }));
}

/**
 * Whether a peer spec is a plain exact version rather than a range expression.
 * @param {string} range - peer dependency spec.
 * @returns {boolean} true when the spec names exactly one version.
 */
export function isExactVersion(range) {
  if (typeof range !== 'string') return false;
  try { parseRange(range); } catch { return false; }
  return !/[<>=|]/.test(range.trim());
}
