(function (root) {
  'use strict';
  const defaults = {users:100,tasks:10,days:22,calls:1,inputTokens:2000,outputTokens:500,inputRate:0.25,outputRate:2,cacheShare:0,cacheRate:0.025,cacheWriteShare:0,cacheWriteRate:0,otherCharges:0,allowance:20};
  const rules = {
    users:{label:'Active users',max:1000000000,integer:true},tasks:{label:'Tasks per user per day',max:1000000},
    days:{label:'Active days',max:31,integer:true},calls:{label:'Model calls per task',max:1000000},
    inputTokens:{label:'Average input tokens',max:1000000000},outputTokens:{label:'Average output tokens',max:1000000000},
    inputRate:{label:'Input price',max:1000000000},outputRate:{label:'Output price',max:1000000000},
    cacheShare:{label:'Cache-read share',max:100},cacheRate:{label:'Cache-read price',max:1000000000},
    cacheWriteShare:{label:'Cache-write share',max:100},cacheWriteRate:{label:'Cache-write price',max:1000000000},
    otherCharges:{label:'Other monthly charges',max:1000000000000},allowance:{label:'Planning allowance',max:1000}
  };
  // Regions select the reporting currency only. Azure source meters remain in USD.
  const regions = {
    USD: ['East US 2', 'East US', 'Central US', 'North Central US', 'South Central US', 'West Central US', 'West US', 'West US 2', 'West US 3'],
    CAD: ['Canada Central', 'Canada East'],
    GBP: ['UK South', 'UK West'],
    EUR: ['North Europe', 'West Europe', 'France Central', 'France South', 'Germany West Central', 'Germany North', 'Italy North', 'Spain Central', 'Austria East', 'Belgium Central'],
    INR: ['Central India', 'South India', 'West India', 'India South Central'],
    AUD: ['Australia East', 'Australia Southeast', 'Australia Central'],
    JPY: ['Japan East', 'Japan West'],
    CHF: ['Switzerland North', 'Switzerland West'],
    SGD: ['Southeast Asia'],
    NZD: ['New Zealand North']
  };
  const regionId = name => name.toLowerCase().replaceAll(' ', '');
  const regionMap = new Map(Object.entries(regions).flatMap(([code, names]) =>
    names.map(name => [regionId(name), code])));
  const currencyForRegion = id => regionMap.get(id) ?? 'USD';

  function parseDiscount(value) {
    if (value == null || value === '') return 0;
    if (!['string','number'].includes(typeof value) ||
        !/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(String(value)) || Number(value) > 100) return null;
    return Number(value);
  }
  function estimate(raw) {
    const p={},errors={};
    for (const key of Object.keys(rules)) {
      const rule=rules[key],value=raw[key];
      if(value===undefined||value===null||String(value).trim()===''){errors[key]='Enter '+rule.label.toLowerCase()+'.';continue;}
      const n=Number(value);
      if(!Number.isFinite(n)||n<0){errors[key]='Enter a number of zero or more.';continue;}
      if(n>rule.max){errors[key]='Use a value no greater than '+rule.max.toLocaleString('en-US')+'.';continue;}
      if(rule.integer&&!Number.isInteger(n)){errors[key]='Enter a whole number.';continue;}
      p[key]=n;
    }
    p.discountPct = parseDiscount(raw.discountPct);
    if (p.discountPct === null) errors.discountPct = 'Enter 0 to 100% with up to two decimal places.';
    if(Object.keys(errors).length)return {ok:false,errors};
    if(p.cacheShare+p.cacheWriteShare>100)return {ok:false,errors:{cacheShare:'Cache reads and writes together cannot exceed 100% of input.',cacheWriteShare:'Cache reads and writes together cannot exceed 100% of input.'}};
    const monthlyTasks=p.users*p.tasks*p.days,monthlyCalls=monthlyTasks*p.calls;
    const inputTotal=monthlyCalls*p.inputTokens,outputTotal=monthlyCalls*p.outputTokens,totalTokens=inputTotal+outputTotal;
    if(!Number.isFinite(totalTokens)||totalTokens>Number.MAX_SAFE_INTEGER)return {ok:false,errors:{users:'This workload is too large for a precise estimate. Split it into smaller workloads.'}};
    const cachedTokens=inputTotal*p.cacheShare/100,cacheWriteTokens=inputTotal*p.cacheWriteShare/100,uncachedTokens=Math.max(0,inputTotal-cachedTokens-cacheWriteTokens);
    const inputCost=uncachedTokens*p.inputRate/1000000,cacheCost=cachedTokens*p.cacheRate/1000000,cacheWriteCost=cacheWriteTokens*p.cacheWriteRate/1000000,outputCost=outputTotal*p.outputRate/1000000;
    const modelList=inputCost+cacheCost+cacheWriteCost+outputCost;
    const discountAmount=raw.customRate ? 0 : modelList*(p.discountPct/100);
    const modelCost=modelList-discountAmount,baseCost=modelCost+p.otherCharges,allowanceCost=baseCost*p.allowance/100,budget=baseCost+allowanceCost;
    return {ok:true,inputs:p,monthlyTasks,monthlyCalls,inputTotal,outputTotal,totalTokens,cachedTokens,cacheWriteTokens,uncachedTokens,inputCost,cacheCost,cacheWriteCost,outputCost,modelList,discountAmount,modelCost,otherCharges:p.otherCharges,baseCost,allowanceCost,budget,annualBudget:budget*12,annualModelCost:modelCost*12,perTask:monthlyTasks>0?modelCost/monthlyTasks:null,perUser:p.users>0?modelCost/p.users:null};
  }
  function estimateForModel(raw,model){
    return estimate({...raw,customRate:false,inputRate:model.inputRate,outputRate:model.outputRate,cacheRate:model.cacheRate??0,cacheWriteRate:model.cacheWriteRate??0,cacheShare:model.cacheRate===null?0:raw.cacheShare,cacheWriteShare:model.cacheWriteRate===null?0:raw.cacheWriteShare});
  }
  const api={defaults,rules,regions,regionId,currencyForRegion,parseDiscount,estimate,estimateForModel};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.FoundryCalculator=api;
})(typeof globalThis!=='undefined'?globalThis:this);
