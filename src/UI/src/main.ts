import './app.css';

import { mount } from 'svelte';

import App from './App.svelte';

const target = document.getElementById('app')!;
target.replaceChildren(); // the "Loading" placeholder from index.html
mount(App, { target });
