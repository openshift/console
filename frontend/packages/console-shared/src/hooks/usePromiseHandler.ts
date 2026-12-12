import { useCallback, useState } from 'react';

export const usePromiseHandler: PromiseHandlerHook = <T extends unknown = any>() => {
  const [inProgress, setInProgress] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const handlePromise = useCallback<PromiseHandlerCallback<T>>((promise) => {
    setInProgress(true);
    return promise
      .then((res) => {
        setErrorMessage('');
        return res;
      })
      .catch((error) => {
        setErrorMessage(
          error.toString?.() ||
            'An error occurred. Try again. If the problem continues, check your permissions and network connection, or contact your cluster administrator.',
        );
        return Promise.reject(error);
      })
      .finally(() => setInProgress(false));
  }, []);
  return [handlePromise, inProgress, errorMessage];
};

type PromiseHandlerCallback<T> = (promise: Promise<T>) => Promise<T>;
type PromiseHandlerHook = <T>() => [PromiseHandlerCallback<T>, boolean, string];
