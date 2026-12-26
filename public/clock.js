// A worker keeps the rhythm: browsers slow down the timers of a hidden page, and not the ones of its workers.
setInterval(() => postMessage(null), 1000);
