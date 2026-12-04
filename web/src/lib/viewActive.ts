import { createContext, useContext } from 'react';

export const ViewActiveContext = createContext(true);

export const useViewActive = (): boolean => useContext(ViewActiveContext);
