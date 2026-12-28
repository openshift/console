import { getFullChartURL, isOCIDigest, parseOCIChartRef } from '../helm-url-chart-utils';

describe('isOCIDigest', () => {
  it('accepts sha256 digests', () => {
    expect(
      isOCIDigest('sha256:abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789'),
    ).toBe(true);
  });

  it('rejects semver tags', () => {
    expect(isOCIDigest('1.0.0')).toBe(false);
    expect(isOCIDigest('1.0.0-rc.1')).toBe(false);
    expect(isOCIDigest('latest')).toBe(false);
  });
});

describe('getFullChartURL', () => {
  const digest = 'sha256:abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';

  it('appends semver tags with :', () => {
    expect(getFullChartURL('oci://registry.example.com/charts/mychart', '1.0.0')).toBe(
      'oci://registry.example.com/charts/mychart:1.0.0',
    );
  });

  it('appends digests with @', () => {
    expect(getFullChartURL('oci://registry.example.com/charts/mychart', digest)).toBe(
      `oci://registry.example.com/charts/mychart@${digest}`,
    );
  });

  it('replaces an existing tag when appending a digest', () => {
    expect(getFullChartURL('oci://registry.example.com/charts/mychart:1.0.0', digest)).toBe(
      `oci://registry.example.com/charts/mychart@${digest}`,
    );
  });

  it('is idempotent when the URL already ends with the digest', () => {
    const url = `oci://registry.example.com/charts/mychart@${digest}`;
    expect(getFullChartURL(url, digest)).toBe(url);
  });

  it('preserves registry ports when stripping tags', () => {
    expect(getFullChartURL('oci://registry.example.com:5000/charts/mychart:1.0.0', '2.0.0')).toBe(
      'oci://registry.example.com:5000/charts/mychart:2.0.0',
    );
  });

  it('does not modify HTTP(S) archive URLs', () => {
    expect(getFullChartURL('https://example.com/chart-1.0.0.tgz', '1.0.0')).toBe(
      'https://example.com/chart-1.0.0.tgz',
    );
  });
});

describe('parseOCIChartRef', () => {
  it('parses tag refs', () => {
    expect(parseOCIChartRef('mychart:1.0.0')).toEqual({
      chartName: 'mychart',
      chartVersion: '1.0.0',
    });
  });

  it('parses digest refs', () => {
    const digest = 'sha256:abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';
    expect(parseOCIChartRef(`mychart@${digest}`)).toEqual({
      chartName: 'mychart',
      chartVersion: digest,
    });
  });

  it('trims whitespace and decodes %20 after @', () => {
    const digest = 'sha256:abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';
    expect(parseOCIChartRef(`mychart@ ${digest}`)).toEqual({
      chartName: 'mychart',
      chartVersion: digest,
    });
    expect(parseOCIChartRef(`mychart@%20${digest}`)).toEqual({
      chartName: 'mychart',
      chartVersion: digest,
    });
  });
});

describe('getFullChartURL whitespace', () => {
  const digest = 'sha256:abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';

  it('normalizes a space after @ in the URL when appending a digest', () => {
    expect(getFullChartURL(`oci://registry.example.com/charts/mychart@ ${digest}`, digest)).toBe(
      `oci://registry.example.com/charts/mychart@${digest}`,
    );
  });

  it('trims whitespace around a pasted digest version', () => {
    expect(getFullChartURL('oci://registry.example.com/charts/mychart', ` ${digest} `)).toBe(
      `oci://registry.example.com/charts/mychart@${digest}`,
    );
  });
});

describe('encoded OCI digest delimiter', () => {
  const digest = 'sha256:abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';

  it('parses and rebuilds a single digest when @ is percent-encoded', () => {
    const encoded = `oci://registry.example.com:5000/charts/mychart%40${digest}`;
    const { chartName, chartVersion } = parseOCIChartRef(encoded.split('/').pop());
    expect(chartName).toBe('mychart');
    expect(chartVersion).toBe(digest);

    const full = getFullChartURL(encoded, chartVersion);
    expect(full).toBe(`oci://registry.example.com:5000/charts/mychart@${digest}`);
    expect(full).not.toMatch(/%40/i);
    expect((full.match(/@/g) || []).length).toBe(1);
  });
});
