// OCI content digests use algorithm:encoded (e.g. sha256:<64 hex>).
const OCI_DIGEST_RE = /^[a-z0-9]+(?:[+._-][a-z0-9]+)*:[a-zA-Z0-9=_-]+$/;

/** Trim and decode a chart version / digest pasted from a URL. */
const normalizeChartVersion = (version: string): string => {
  try {
    return decodeURIComponent(version).trim();
  } catch {
    return version.trim();
  }
};

export const isOCIDigest = (version: string): boolean =>
  OCI_DIGEST_RE.test(normalizeChartVersion(version));

// Optional whitespace after @ (common when pasting digests).
const OCI_DIGEST_SUFFIX_RE = /@\s*[a-z0-9]+(?:[+._-][a-z0-9]+)*:[a-zA-Z0-9=_-]+$/i;

// OCI delimiter is @; also accept percent-encoded %40.
const normalizeOCIDigestDelimiter = (value: string): string => value.replace(/%40/gi, '@');

const stripOCIRef = (chartURL: string): string => {
  const normalizedChartURL = normalizeOCIDigestDelimiter(chartURL);
  return normalizedChartURL.replace(OCI_DIGEST_SUFFIX_RE, '').replace(/:[^/@]+$/, '');
};

// Only OCI refs use tag (:version) or digest (@sha256:...); HTTP(S) .tgz URLs are left as-is.
export const getFullChartURL = (chartURL: string, chartVersion: string): string => {
  const version = normalizeChartVersion(chartVersion);
  if (!version || !/^oci:\/\//i.test(chartURL)) {
    return chartURL;
  }
  const base = stripOCIRef(chartURL.trim());
  return isOCIDigest(version) ? `${base}@${version}` : `${base}:${version}`;
};

/** Parse chart name and version/digest from an OCI path filename (last path segment). */
export const parseOCIChartRef = (filename: string): { chartName: string; chartVersion: string } => {
  const normalizedFilename = normalizeOCIDigestDelimiter(filename);
  const atIdx = normalizedFilename.lastIndexOf('@');
  if (atIdx >= 0) {
    return {
      chartName: normalizedFilename.slice(0, atIdx).trim(),
      chartVersion: normalizeChartVersion(normalizedFilename.slice(atIdx + 1)),
    };
  }
  const [chartName, chartVersion = ''] = normalizedFilename.split(':');
  return { chartName, chartVersion: normalizeChartVersion(chartVersion) };
};
