import { start } from './app.tsx';
import { demoApi } from './demo.ts';
import './style.css';

start(demoApi(new URLSearchParams(location.search).get('demo') ?? 'normal'));
