import React from 'react';
import { createRoot } from 'react-dom/client';
import { MantineProvider, createTheme } from '@mantine/core';
import { Provider } from 'react-redux';
import '@mantine/core/styles.css';
import './theme.css';
import App from './App';
import { store } from './bootstrapStore';
const theme = createTheme({
  primaryColor: 'indigo',
  fontFamily: 'Inter,Segoe UI,sans-serif',
  defaultRadius: 'md',
});
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Provider store={store}>
      <MantineProvider theme={theme}>
        <App />
      </MantineProvider>
    </Provider>
  </React.StrictMode>,
);
