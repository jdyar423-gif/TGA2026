const { open } = require('./lib.cjs');
(async () => {
  const g = await open('&time=21&weather=afterRain');
  console.log('load ms', g.loadMs);
  console.log(JSON.stringify(await g.tel()));
  console.log(await g.ev('JSON.stringify(__game.missions.list())'));
  console.log(await g.ev('JSON.stringify(__game.places())'));
  console.log(await g.ev('JSON.stringify(__game.camera.bookmarks())'));
  console.log(await g.ev('JSON.stringify(__ui.state())'));
  console.log(await g.ev('JSON.stringify(__game.missions.state())'));
  await g.shot('00-start');
  console.log('errors', await g.ev('JSON.stringify(__game.errors())'), g.consoleErr);
  await g.browser.close();
})();
