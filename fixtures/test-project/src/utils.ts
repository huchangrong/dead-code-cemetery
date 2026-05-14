export function usedFunction(): string {
  return 'used';
}

export function unusedFunction(): string {
  return 'unused';
}

const usedVariable = 'used';
const unusedVariable = 'unused';

export class UsedClass {
  name: string;
  constructor(name: string) {
    this.name = name;
  }
}

export class UnusedClass {
  name: string;
  constructor(name: string) {
    this.name = name;
  }
}

function privateUnusedFunction(): void {
  console.log('private unused');
}

export interface UsedInterface {
  id: number;
}

export interface UnusedInterface {
  name: string;
}