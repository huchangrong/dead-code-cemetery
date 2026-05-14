export function usedFunction() {
  return "hello";
}

function unusedFunction() {
  return "unused";
}

const unusedVar = 42;

console.log(usedFunction());
