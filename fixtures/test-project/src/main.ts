import { usedFunction, UsedClass, UsedInterface } from './utils';

const result = usedFunction();
console.log(result);

const obj: UsedInterface = { id: 1 };
const instance = new UsedClass('test');

if (false) {
  console.log('dead branch');
}

if (null) {
  console.log('another dead branch');
}