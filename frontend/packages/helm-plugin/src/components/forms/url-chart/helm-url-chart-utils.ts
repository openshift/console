// OCI content digests use algorithm:encoded (e.g. sha256:<64 hex>).
export const OCI_DIGEST_RE = /^[a-z0-9]+(?:[+._-][a-z0-9]+)*:[a-zA-Z0-9=_-]+$/;

/** Trim and decode a chart version / digest pasted from a URL. */
export const normalizeChartVersion = (version: string): string => {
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

const stripOCIRef = (chartURL: string): string =>
  chartURL.replace(OCI_DIGEST_SUFFIX_RE, '').replace(/:[^/@]+$/, '');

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
  const atIdx = filename.lastIndexOf('@');
  if (atIdx >= 0) {
    return {
      chartName: filename.slice(0, atIdx).trim(),
      chartVersion: normalizeChartVersion(filename.slice(atIdx + 1)),
    };
  }
  const [chartName, chartVersion = ''] = filename.split(':');
  return { chartName, chartVersion: normalizeChartVersion(chartVersion) };
};
