import { WelfareLottery } from '../contracts/src/WelfareLottery.js';
import {
  Mina,
  PrivateKey,
  AccountUpdate,
} from 'o1js';

async function main() {
  console.log('Starting deployment...');
 
  // 连接 Berkeley 测试网
  const Network = Mina.Network('https://proxy.berkeley.minaexplorer.com/graphql');
  Mina.setActiveInstance(Network);
  
  // 部署账户
  const deployerKey = PrivateKey.fromBase58('YOUR_PRIVATE_KEY');
  const deployerAccount = deployerKey.toPublicKey();
  
  // 合约密钥
  const zkAppPrivateKey = PrivateKey.random();
  const zkAppAddress = zkAppPrivateKey.toPublicKey();
  
  console.log('Compiling contract...');
  await WelfareLottery.compile();
  
  console.log('Deploying contract...');
  const zkApp = new WelfareLottery(zkAppAddress);
  
  try {
    const txn = await Mina.transaction(deployerAccount, async () => {
      AccountUpdate.fundNewAccount(deployerAccount);
      zkApp.deploy();
    });
    
    await txn.prove();
    const result = await txn.sign([deployerKey, zkAppPrivateKey]).send();
    
    console.log(`Contract deployed to: ${zkAppAddress.toBase58()}`);
    console.log(`Transaction hash: ${result.hash}`);
  } catch (err) {
    console.error(err);
  }
}

main().catch(console.error);