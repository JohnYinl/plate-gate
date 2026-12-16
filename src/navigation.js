import { syncMapFrame } from './ui/map-panel.js';

// Switching views never reloads settings, submits a form, or clears a draft.
const viewButtons = [...document.querySelectorAll('nav [data-view]')];
for(const button of viewButtons){
  const view=document.getElementById('view-'+button.dataset.view);
  button.setAttribute('aria-controls',view.id);
  button.addEventListener('click',()=>{
    for(const item of viewButtons){
      item.setAttribute('aria-pressed',String(item===button));
      document.getElementById(item.getAttribute('aria-controls')).hidden=item!==button;
    }
    window.scrollTo(0,0);
    syncMapFrame();
  });
}
