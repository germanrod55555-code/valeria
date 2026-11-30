import {compare} from './core.mjs';
let fixture;
onmessage=async e=>{try{fixture??=await fetch('./experiment.json').then(r=>r.json());postMessage({rows:compare(fixture,e.data.n,e.data.steps)});}catch(error){postMessage({error:error.message});}};
