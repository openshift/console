import type { FormEvent, FormEventHandler } from 'react';
import { useState, useCallback, useMemo, Fragment } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Content,
  ContentVariants,
  Form,
  FormGroup,
  Modal,
  ModalBody,
  ModalHeader,
  ModalVariant,
  Radio,
} from '@patternfly/react-core';
import { RhUiAiInfoIcon } from '@patternfly/react-icons';
import * as _ from 'lodash';
import { Trans, useTranslation } from 'react-i18next';
import type { OverlayComponent } from '@console/dynamic-plugin-sdk/src/app/modal-support/OverlayProvider';
import { useK8sWatchResource } from '@console/internal/components/utils/k8s-watch-hook';
import { UpdateWorkflowOLSButton } from '@console/shared/src/components/cluster-updates/explain-button';
import { DropdownWithSwitch } from '@console/shared/src/components/dropdown/dropdown-with-switch/DropdownWithSwitch';
import { ModalFooterWithAlerts } from '@console/shared/src/components/modals/ModalFooterWithAlerts';
import { useFlag } from '@console/shared/src/hooks/useFlag';
import { usePromiseHandler } from '@console/shared/src/hooks/usePromiseHandler';
import type { ModalComponentProps } from '@console/shared/src/types/modal';
import { ClusterVersionModel, MachineConfigPoolModel, NodeModel } from '../../models';
import type { ClusterVersionKind, MachineConfigPoolKind } from '../../module/k8s';
import {
  getConditionUpgradeableFalse,
  getDesiredClusterVersion,
  getMCPsToPausePromises,
  getNotRecommendedUpdateCondition,
  getSortedAvailableUpdates,
  getSortedNotRecommendedUpdates,
  isMCPMaster,
  isMCPPaused,
  isMinorVersionNewer,
  k8sPatch,
  NodeTypeNames,
  referenceForModel,
  sortMCPsByCreationTimestamp,
} from '../../module/k8s';
import {
  ClusterNotUpgradeableAlert,
  UpdateBlockedLabel,
} from '../cluster-settings/cluster-settings-utils';
import { MachineConfigPoolsSelector } from '../machine-config-pools-selector';
import { FieldLevelHelp } from '../utils/field-level-help';
import { LinkifyExternal } from '../utils/link';

enum UpgradeTypes {
  Full = 'Full',
  Partial = 'Partial',
}

export const ClusterUpdateModal = (props: ClusterUpdateModalProps) => {
  const { cancel, close, cv } = props;
  const [handlePromise, inProgress, errorMessage] = usePromiseHandler();
  const clusterUpgradeableFalse = !!getConditionUpgradeableFalse(cv);
  const availableSortedUpdates = getSortedAvailableUpdates(cv);
  const notRecommendedSortedUpdates = getSortedNotRecommendedUpdates(cv);
  const currentVersion = getDesiredClusterVersion(cv);
  const currentMinorVersionPatchUpdate = useMemo(
    () =>
      availableSortedUpdates.find((update) => !isMinorVersionNewer(currentVersion, update.version)),
    [availableSortedUpdates, currentVersion],
  );
  const [desiredVersion, setDesiredVersion] = useState(
    (clusterUpgradeableFalse
      ? currentMinorVersionPatchUpdate?.version
      : availableSortedUpdates[0]?.version) || '',
  );
  const [machineConfigPools, machineConfigPoolsLoaded, machineConfigPoolsLoadError] =
    useK8sWatchResource<MachineConfigPoolKind[]>({
      isList: true,
      kind: referenceForModel(MachineConfigPoolModel),
    });
  const [error, setError] = useState('');
  // Computed once from the first watch result so later watch changes don't
  // affect user input.
  const [machineConfigPoolsToPause, setMachineConfigPoolsToPause] = useState<string[]>(() =>
    machineConfigPools
      .filter((mcp) => !isMCPMaster(mcp) && isMCPPaused(mcp))
      .map((mcp) => mcp.metadata.name),
  );
  const [upgradeType, setUpgradeType] = useState<UpgradeTypes>(UpgradeTypes.Full);
  const [includeNotRecommended, setIncludeNotRecommended] = useState(false);
  // Store the paused pool names that were acknowledged so a later watch change
  // invalidates the acknowledgement if the paused set changes.
  const [acknowledgedPausedPoolNames, setAcknowledgedPausedPoolNames] = useState('');
  const { t } = useTranslation('public');
  const isLightspeedAvailable = useFlag('LIGHTSPEED_PLUGIN');

  const onSelectVersion = (event, selection) => {
    event.preventDefault();
    setDesiredVersion(selection);
  };
  const handleUpgradeTypeChange = (value: typeof upgradeType) => {
    setUpgradeType(value);
    // Acknowledgement only applies to Full + paused pools; clear when leaving Full.
    if (value !== UpgradeTypes.Full) {
      setAcknowledgedPausedPoolNames('');
    }
  };
  const handleMCPSelectionChange = (event: FormEvent<HTMLInputElement>, checked: boolean) => {
    const checkedItems = [...machineConfigPoolsToPause];
    checked
      ? checkedItems.push(event.currentTarget.id)
      : _.pull(checkedItems, event.currentTarget.id);
    setMachineConfigPoolsToPause(checkedItems);
  };
  const pauseableMCPs = useMemo(
    () => machineConfigPools.filter((mcp) => !isMCPMaster(mcp)).sort(sortMCPsByCreationTimestamp),
    [machineConfigPools],
  );
  const pausedMCPs = useMemo(
    () => pauseableMCPs.filter((mcp) => isMCPPaused(mcp)),
    [pauseableMCPs],
  );
  const pausedPoolNames = pausedMCPs.map((mcp) => mcp.metadata.name).join(', ');
  // Clear acknowledgement whenever the paused set changes, including when it
  // returns to a previously acknowledged set. Adjust during render instead of
  // an effect to avoid cascading renders (React "adjusting state when a prop
  // changes" pattern).
  const [prevPausedPoolNames, setPrevPausedPoolNames] = useState(pausedPoolNames);
  if (pausedPoolNames !== prevPausedPoolNames) {
    setPrevPausedPoolNames(pausedPoolNames);
    setAcknowledgedPausedPoolNames('');
  }
  const pausedPoolsAcknowledged =
    acknowledgedPausedPoolNames !== '' && acknowledgedPausedPoolNames === pausedPoolNames;
  const requiresPausedPoolsAcknowledgement =
    upgradeType === UpgradeTypes.Full && pausedMCPs.length > 0;
  const machineConfigPoolsLoadErrorMessage =
    upgradeType === UpgradeTypes.Full && machineConfigPoolsLoadError
      ? t(
          'Unable to load MachineConfigPools, so the console cannot check for paused pools. Try reloading the page, or check that you have permission to list MachineConfigPools. To update only the control plane, select "Control plane only update".',
        )
      : '';
  const desiredRecommendedUpdate = useMemo(
    () => availableSortedUpdates.find((update) => update.version === desiredVersion),
    [availableSortedUpdates, desiredVersion],
  );
  const desiredNotRecommendedUpdate = useMemo(
    () => notRecommendedSortedUpdates.find((update) => update.release?.version === desiredVersion),
    [notRecommendedSortedUpdates, desiredVersion],
  );
  const desiredNotRecommendedUpdateConditions = getNotRecommendedUpdateCondition(
    desiredNotRecommendedUpdate?.conditions,
  );
  const submit: FormEventHandler<HTMLFormElement> = useCallback(
    (e) => {
      e.preventDefault();
      if (
        upgradeType === UpgradeTypes.Full &&
        (!machineConfigPoolsLoaded ||
          !!machineConfigPoolsLoadError ||
          (requiresPausedPoolsAcknowledgement && !pausedPoolsAcknowledged))
      ) {
        return;
      }
      if (!desiredRecommendedUpdate && !desiredNotRecommendedUpdate) {
        setError(
          t(
            'Version {{desiredVersion}} not found among the supported updates. Select another version.',
            { desiredVersion },
          ),
        );
        return;
      }

      // Clear any previous error message.
      setError('');
      let MCPsToPausePromises;
      let MCPsToResumePromises;
      if (upgradeType === UpgradeTypes.Full) {
        MCPsToPausePromises = [];
        MCPsToResumePromises = getMCPsToPausePromises(pausedMCPs, false);
      } else {
        const MCPsToPause = pauseableMCPs.filter((mcp) =>
          machineConfigPoolsToPause.find((m) => m === mcp.metadata.name),
        );
        const MCPsToResume = pauseableMCPs.filter((mcp) => !MCPsToPause.includes(mcp));
        MCPsToPausePromises = getMCPsToPausePromises(MCPsToPause, true);
        MCPsToResumePromises = getMCPsToPausePromises(MCPsToResume, false);
      }
      const patch = [
        {
          op: 'add',
          path: '/spec/desiredUpdate',
          value: desiredNotRecommendedUpdate
            ? desiredNotRecommendedUpdate.release
            : desiredRecommendedUpdate,
        },
      ];
      handlePromise(
        Promise.all([
          k8sPatch(ClusterVersionModel, cv, patch),
          ...MCPsToResumePromises,
          ...MCPsToPausePromises,
        ]),
      )
        .then(() => close())
        .catch(() => {});
    },
    [
      desiredRecommendedUpdate,
      desiredNotRecommendedUpdate,
      t,
      desiredVersion,
      upgradeType,
      machineConfigPoolsLoaded,
      machineConfigPoolsLoadError,
      requiresPausedPoolsAcknowledgement,
      pausedMCPs,
      pausedPoolsAcknowledged,
      pauseableMCPs,
      machineConfigPoolsToPause,
      handlePromise,
      cv,
      close,
    ],
  );
  const dropdownItem = (version) => {
    const isDisabled = clusterUpgradeableFalse && isMinorVersionNewer(currentVersion, version);
    return {
      isDisabled,
      key: version,
      title: isDisabled ? (
        <>
          {version} <UpdateBlockedLabel />
        </>
      ) : (
        version
      ),
    };
  };
  const recommendedOptions = availableSortedUpdates.map(({ version }) => dropdownItem(version));
  const notRecommendedOptions = notRecommendedSortedUpdates.map(({ release: { version } }) =>
    dropdownItem(version),
  );
  const options = [
    {
      items: recommendedOptions,
      key: 'recommended',
      label: t('Recommended'),
    },
  ];
  if (includeNotRecommended) {
    options.unshift({
      items: notRecommendedOptions,
      key: 'notRecommended',
      label: t('Have known issues'),
    });
  }

  return (
    <>
      <ModalHeader
        title={t('Select a version')}
        data-test-id="modal-title"
        data-test="modal-title"
        labelId="cluster-update-modal-title"
      />
      <ModalBody>
        <Form id="cluster-update-form" onSubmit={submit}>
          {clusterUpgradeableFalse && <ClusterNotUpgradeableAlert onCancel={cancel} cv={cv} />}
          <FormGroup label={t('Current version')} fieldId="current-version">
            <Content component={ContentVariants.p}>{currentVersion}</Content>
          </FormGroup>
          <FormGroup label={t('Select a version')} fieldId="version-select">
            <DropdownWithSwitch
              isFullWidth
              onSelect={onSelectVersion}
              options={options}
              selected={desiredVersion}
              switchIsChecked={includeNotRecommended}
              switchIsDisabled={notRecommendedOptions.length === 0}
              switchLabel={
                <>
                  {t('Include versions with known issues')}
                  <FieldLevelHelp>
                    {t(
                      'These versions are supported, but include known issues. Review the known issues before updating.',
                    )}
                  </FieldLevelHelp>
                </>
              }
              switchLabelIsReversed
              switchOnChange={(val) => setIncludeNotRecommended(val)}
              toggleLabel={desiredVersion}
            />
            {desiredNotRecommendedUpdate && desiredNotRecommendedUpdateConditions?.message && (
              <Alert
                className="pf-v6-u-mt-sm"
                isInline
                title={t(
                  'Updating your cluster to {{desiredVersion}} is supported, but it includes known issues. Review the known issues before you update.',
                  { desiredVersion: desiredNotRecommendedUpdate.release.version },
                )}
                variant="info"
                data-test="update-cluster-modal-not-recommended-alert"
              >
                <Content>
                  <Content component={ContentVariants.p}>
                    <LinkifyExternal>
                      {desiredNotRecommendedUpdateConditions.message.split('\n').map((item) => (
                        <Fragment key={item}>
                          {item}
                          <br />
                        </Fragment>
                      ))}
                    </LinkifyExternal>
                  </Content>
                </Content>
              </Alert>
            )}
          </FormGroup>
          <FormGroup
            label={
              <>
                {t('Update options')}
                <FieldLevelHelp>
                  <Trans t={t} ns="public">
                    <strong>Full cluster update</strong> updates all your nodes, but takes longer.{' '}
                    <strong>Control plane only update</strong> lets you pause worker and custom pool
                    nodes to fit your maintenance schedule.
                  </Trans>
                </FieldLevelHelp>
              </>
            }
            role="radiogroup"
          >
            <Radio
              isChecked={upgradeType === UpgradeTypes.Full}
              name={UpgradeTypes.Full}
              onChange={() => handleUpgradeTypeChange(UpgradeTypes.Full)}
              label={t('Full cluster update')}
              id={UpgradeTypes.Full}
              value={UpgradeTypes.Full}
              description={t(
                'Updates {{master}}, {{worker}}, and custom pool {{resource}} at the same time. This might take longer, so allocate enough time for maintenance.',
                {
                  master: NodeTypeNames.Master,
                  worker: NodeTypeNames.Worker,
                  resource: NodeModel.labelPlural,
                },
              )}
              className="pf-v6-u-mb-sm"
              body={
                machineConfigPoolsLoaded &&
                pausedMCPs.length > 0 &&
                upgradeType === UpgradeTypes.Full && (
                  <Alert
                    variant="warning"
                    isInline
                    title={t('Paused MachineConfigPools will resume')}
                    data-test="update-cluster-modal-paused-nodes-warning"
                  >
                    <Content component={ContentVariants.p}>
                      <Trans t={t} ns="public">
                        Updates resume for these paused MachineConfigPools: {{ pausedPoolNames }}.
                        To update only the control plane, select{' '}
                        <strong>Control plane only update</strong>.
                      </Trans>
                    </Content>
                    <Checkbox
                      className="pf-v6-u-mt-sm"
                      id="update-cluster-modal-paused-pools-ack"
                      data-test="update-cluster-modal-paused-pools-ack"
                      isChecked={pausedPoolsAcknowledged}
                      onChange={(_event, checked) =>
                        setAcknowledgedPausedPoolNames(checked ? pausedPoolNames : '')
                      }
                      label={t(
                        'I understand that a full cluster update resumes these paused MachineConfigPools.',
                      )}
                    />
                  </Alert>
                )
              }
              data-test="update-cluster-modal-full-update-radio"
            />
            <Radio
              isChecked={upgradeType === UpgradeTypes.Partial}
              name={UpgradeTypes.Partial}
              onChange={() => handleUpgradeTypeChange(UpgradeTypes.Partial)}
              label={t('Control plane only update')}
              id={UpgradeTypes.Partial}
              value={UpgradeTypes.Partial}
              description={t(
                'Pause {{worker}} or custom pool {{resource}} updates to fit your maintenance schedule.',
                { worker: NodeTypeNames.Worker, resource: NodeModel.label },
              )}
              className="pf-v6-u-mb-md"
              body={
                upgradeType === UpgradeTypes.Partial && (
                  <MachineConfigPoolsSelector
                    machineConfigPools={pauseableMCPs}
                    selected={machineConfigPoolsToPause}
                    onChange={handleMCPSelectionChange}
                  />
                )
              }
              data-test="update-cluster-modal-partial-update-radio"
            />
          </FormGroup>
          {/* OLS Update Precheck Section */}
          {isLightspeedAvailable && desiredVersion && (
            <Alert
              variant="info"
              customIcon={
                <RhUiAiInfoIcon style={{ color: 'var(--pf-t--global--color--purple--300)' }} />
              }
              isInline
              title={
                <>
                  <Content component={ContentVariants.p}>{t('Update prerequisites')}</Content>
                  <Content component={ContentVariants.small}>
                    {t('Updating from {{currentVersion}} to {{desiredVersion}}', {
                      currentVersion,
                      desiredVersion,
                    })}
                  </Content>
                </>
              }
              actionLinks={
                <UpdateWorkflowOLSButton
                  phase="pre-check"
                  cv={cv}
                  targetVersion={desiredVersion}
                  variant="secondary"
                  data-test="ols-update-modal-precheck"
                  onClick={() => {
                    // Close modal when OLS opens
                    close();
                  }}
                />
              }
              data-test="update-cluster-modal-ols-precheck"
            />
          )}
          <Alert
            variant="warning"
            isInline
            isPlain
            title={t('Cluster updates are irreversible')}
            data-test="update-cluster-modal-irreversibility-notice"
          >
            {t('After an update begins, you cannot roll back to the previous version.')}
          </Alert>
        </Form>
      </ModalBody>
      <ModalFooterWithAlerts
        errorMessage={errorMessage || error || machineConfigPoolsLoadErrorMessage}
      >
        <Button
          type="submit"
          variant="primary"
          isLoading={inProgress}
          form="cluster-update-form"
          data-test="confirm-action"
          id="confirm-action"
          isDisabled={
            !desiredVersion ||
            (upgradeType === UpgradeTypes.Full &&
              (!machineConfigPoolsLoaded || !!machineConfigPoolsLoadError)) ||
            (upgradeType === UpgradeTypes.Partial && machineConfigPoolsToPause.length === 0) ||
            (requiresPausedPoolsAcknowledgement && !pausedPoolsAcknowledged)
          }
        >
          {t('Update cluster')}
        </Button>
        <Button
          variant="link"
          onClick={cancel}
          type="button"
          data-test-id="modal-cancel-action"
          data-test="modal-cancel-action"
        >
          {t('Cancel')}
        </Button>
      </ModalFooterWithAlerts>
    </>
  );
};

export const ClusterUpdateModalOverlay: OverlayComponent<ClusterUpdateModalProps> = (props) => (
  <Modal
    isOpen
    onClose={props.closeOverlay}
    variant={ModalVariant.small}
    aria-labelledby="cluster-update-modal-title"
    data-test="update-cluster-modal"
  >
    <ClusterUpdateModal {...props} close={props.closeOverlay} cancel={props.closeOverlay} />
  </Modal>
);

type ClusterUpdateModalProps = {
  cv: ClusterVersionKind;
} & ModalComponentProps;
