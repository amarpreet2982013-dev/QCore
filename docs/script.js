const runButton = document.querySelector("#run-demo");
const status = document.querySelector("#status");
const result00 = document.querySelector("#result-00");
const result11 = document.querySelector("#result-11");

runButton.addEventListener("click", () => {
  runButton.disabled = true;
  status.textContent = "Running two-qubit Bell-state demo...";

  window.setTimeout(() => {
    result00.textContent = "50%";
    result11.textContent = "50%";
    status.textContent = "Demo complete: |00> and |11> have equal probability.";
    runButton.disabled = false;
  }, 400);
});
