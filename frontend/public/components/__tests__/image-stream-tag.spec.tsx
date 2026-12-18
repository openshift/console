import { render } from '@testing-library/react';
import * as ReactRouter from 'react-router';
import { DetailsPage } from '../factory/details';
import type { DetailsPageProps } from '../factory/details';
import { ImageStreamTagsDetailsPage } from '../image-stream-tag';

jest.mock('react-router', () => ({
  ...jest.requireActual('react-router'),
  useParams: jest.fn(),
  useLocation: jest.fn(),
}));

jest.mock('../factory/details', () => ({
  DetailsPage: jest.fn(() => null),
}));

const mockDetailsPage = DetailsPage as unknown as jest.Mock;
const mockUseParams = ReactRouter.useParams as jest.Mock;
const mockUseLocation = ReactRouter.useLocation as jest.Mock;

const renderDetailsPage = (): DetailsPageProps => {
  render(<ImageStreamTagsDetailsPage name="ruby:latest" namespace="test-ns" />);
  return mockDetailsPage.mock.calls[0][0];
};

describe('ImageStreamTagsDetailsPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseParams.mockReturnValue({ ns: 'test-ns', name: 'ruby:latest' });
    mockUseLocation.mockReturnValue({
      pathname: '/k8s/ns/test-ns/imagestreamtags/ruby:latest',
      search: '',
      hash: '',
      state: null,
      key: 'test',
    });
  });

  it('should pass the ImageStreamTag group~version~Kind reference as the details page kind', () => {
    expect(renderDetailsPage().kind).toBe('image.openshift.io~v1~ImageStreamTag');
  });

  it('should pass the image stream tag name and namespace for the primary watch', () => {
    const { name, namespace } = renderDetailsPage();

    expect({ name, namespace }).toEqual({ name: 'ruby:latest', namespace: 'test-ns' });
  });

  it('should watch the parent ImageStream of the image stream tag', () => {
    expect(renderDetailsPage().resources).toEqual([
      {
        kind: 'ImageStream',
        name: 'ruby',
        namespace: 'test-ns',
        isList: false,
        prop: 'imageStream',
      },
    ]);
  });

  it('should provide the Details, YAML, and History tabs', () => {
    const tabs = renderDetailsPage().pages.map(({ href, nameKey }) => ({ href, nameKey }));

    expect(tabs).toEqual([
      { href: '', nameKey: 'public~Details' },
      { href: 'yaml', nameKey: 'public~YAML' },
      { href: 'history', nameKey: 'public~History' },
    ]);
  });

  it('should link the breadcrumbs to the ImageStreams list and the parent ImageStream', () => {
    const breadcrumbs = renderDetailsPage().breadcrumbsFor({
      metadata: { name: 'ruby:latest', namespace: 'test-ns' },
    });

    expect(breadcrumbs).toEqual([
      { name: 'ImageStreams', path: '/k8s/ns/test-ns/imagestreams' },
      { name: 'ruby', path: '/k8s/ns/test-ns/imagestreams/ruby' },
      { name: 'ImageStreamTag details', path: '/k8s/ns/test-ns/imagestreamtags/ruby:latest' },
    ]);
  });
});
