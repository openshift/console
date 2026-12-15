export const getProductName = (): string => {
  let productName: string;
  switch (window.SERVER_FLAGS?.branding) {
    case 'openshift':
    case 'ocp':
      productName = 'Red Hat OpenShift';
      break;
    case 'online':
      productName = 'Red Hat OpenShift Online';
      break;
    case 'dedicated':
      productName = 'Red Hat OpenShift Dedicated';
      break;
    case 'azure':
      productName = 'Azure Red Hat OpenShift';
      break;
    case 'rosa':
      productName = 'Red Hat OpenShift Service on AWS';
      break;
    default:
      productName = 'OKD';
  }
  return window.SERVER_FLAGS?.customProductName || productName;
};
