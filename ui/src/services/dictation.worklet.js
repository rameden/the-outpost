// The recorder's tap (services/dictation.service.ts): the browser runs this on its audio thread and
// it hands the microphone's sound to the page as plain samples, a stretch at a time. It keeps
// nothing: each stretch is posted and let go. "end" from the page posts what's left, then "end" back.
//
// Plain JavaScript, loaded as a built file of its own (the page's Content-Security-Policy allows
// scripts the camp serves and no others, so it can't be made from a string in the page).

const STRETCH = 1024; // samples posted at a time: about 21 ms at 48 kHz

class Tap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.held = new Float32Array(STRETCH);
    this.at = 0;
    this.over = false;
    this.port.onmessage = (ev) => {
      if (ev.data !== "end" || this.over) return;
      this.over = true;
      if (this.at) this.port.postMessage(this.held.slice(0, this.at));
      this.port.postMessage("end");
    };
  }

  // One input, mixed down to one channel by the node itself (channelCount 1, explicit).
  process(inputs) {
    if (this.over) return false;
    const sound = inputs[0] && inputs[0][0];
    if (!sound) return true;
    let from = 0;
    while (from < sound.length) {
      const n = Math.min(sound.length - from, STRETCH - this.at);
      this.held.set(sound.subarray(from, from + n), this.at);
      this.at += n;
      from += n;
      if (this.at === STRETCH) {
        this.port.postMessage(this.held, [this.held.buffer]);
        this.held = new Float32Array(STRETCH);
        this.at = 0;
      }
    }
    return true;
  }
}

registerProcessor("outpost-dictation-tap", Tap);
