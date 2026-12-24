'use strict';

const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('lectorDesktop', {
  isDesktop: true,
  platform: process.platform,
  version: '1.18.0',
});
