const {test}=require('node:test');
const assert=require('node:assert/strict');
const {harness}=require('./background.test.cjs');
test('private restore uses browser preferences, Chromium expansion and q floor',async()=>{
 const h=harness(); h.chrome.i18n={getAcceptLanguages:async()=>['fr-CA','fr-FR','de-DE','en-US']};
 assert.equal(await h.run('getNativeAcceptLanguageHeader()'),'fr-CA,fr-FR,fr;q=0.8,de-DE;q=0.7,de;q=0.6,en-US;q=0.5,en;q=0.4'.replace('fr-FR,','fr-FR;q=0.9,'));
 h.chrome.i18n.getAcceptLanguages=async()=>['en','fr','de','es','it','pt','nl','da','sv','fi','ja'];
 assert.equal(await h.run('getNativeAcceptLanguageHeader()'),'en,fr;q=0.9,de;q=0.8,es;q=0.7,it;q=0.6,pt;q=0.5,nl;q=0.4,da;q=0.3,sv;q=0.2,fi;q=0.1,ja;q=0.1');
});
